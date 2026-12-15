---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-07T23:24:53-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-07T23:24:43-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-s3-client-library.md: "2026-12-07T23:23:12-03:00"
  docs/decisions/technical-decisions-accepted-upload-formats.md: "2026-12-07T23:14:50-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-10-26T22:42:32-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar no `nestjs-project` o upload de vídeos de até 10GB sem impacto na performance, com pré-cadastro automático do vídeo como rascunho ao iniciar o upload, armazenamento de arquivos (vídeos e thumbnails), processamento automático em segundo plano (filas) com extração de duração e metadados e geração de thumbnail a partir de um frame, URL única por vídeo, reprodução via streaming e download do vídeo pelo usuário — de forma que upload de até 10GB, processamento automático, streaming e URLs únicas estejam funcionando.

---

## Step Implementations

### SI-03.1 — Infra: dependências, variáveis de ambiente e namespaces de configuração

**Description:** Instala as bibliotecas de storage e fila e registra no schema Joi, no `.env.example` e nos namespaces `registerAs` todas as variáveis da fase, para que os SIs seguintes só consumam configuração tipada.

**Technical actions:**

1. Instalar `@aws-sdk/client-s3@^3.1186.0`, `@aws-sdk/s3-request-presigner@^3.1186.0`, `@nestjs/bullmq@^12.0.2` e `bullmq@^6.7.13` (`docker compose exec nestjs-api npm install ...`) (per `s3-client-library/TD-01`, `phase-03-videos/TD-03`)
2. Estender `src/config/env.validation.ts` com cada variável Joi da tabela `### Configuration & Infrastructure → Environment variables` (exceto as marcadas "Compose only"), com as regras e defaults exatamente como listados (per `phase-01-configuracao-base/TD-02`)
3. Atualizar `.env.example` com todas as variáveis da tabela, incluindo `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` e `MINIO_API_CORS_ALLOW_ORIGIN`; hosts como nomes de serviço Compose (`S3_ENDPOINT=http://minio:9000`, `REDIS_HOST=redis`) e `S3_PUBLIC_ENDPOINT=http://localhost:9000`
4. Criar `src/config/storage.config.ts` (`registerAs('storage', ...)` com `S3_*` e `CORS_ALLOWED_ORIGIN`), `src/config/queue.config.ts` (`REDIS_HOST`, `REDIS_PORT`) e `src/config/video.config.ts` (part size, TTLs, retries, concurrency, manutenção) e registrá-los em `ConfigModule.forRoot({ load: [...] })` (per `phase-01-configuracao-base/TD-03`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: rejeita ausência de `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`; aplica defaults de `REDIS_*`, TTLs, retries e manutenção; rejeita `UPLOAD_PART_SIZE_BYTES < 5242880` | `src/config/env.validation.integration-spec.ts` |
| `storageConfig`, `queueConfig`, `videoConfig` | Unit: factories mapeiam env → objeto tipado com números convertidos | `src/config/video-phase.config.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Iniciar a aplicação sem `S3_BUCKET` falha no bootstrap com erro de validação Joi citando `S3_BUCKET`
- Iniciar a aplicação sem `REDIS_HOST`/`REDIS_PORT` usa `redis`/`6379`
- `.env.example` contém todas as variáveis listadas em `### Configuration & Infrastructure → Environment variables`
- `package.json` lista as quatro dependências nas faixas `^3.1186.0`, `^3.1186.0`, `^12.0.2`, `^6.7.13`

---

### SI-03.2 — Infra: serviços MinIO e Redis no Docker Compose

**Description:** Adiciona ao `nestjs-project/compose.yaml` o object storage e o Redis da fila, com imagem fixada, volume e healthcheck, e faz a API depender deles.

**Technical actions:**

1. Adicionar o serviço `minio` conforme `### Configuration & Infrastructure → Docker Compose` — imagem `pgsty/minio:RELEASE.2026-08-04T00-00-00Z@sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372`, `command: server /data --console-address ":9001"`, portas `9000`/`9001`, volume `minio-data`, env `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`/`MINIO_API_CORS_ALLOW_ORIGIN`, healthcheck em `/minio/health/live` (per `phase-03-videos/TD-01`)
2. Adicionar o serviço `redis` — imagem oficial com tag explícita, porta não publicada, volume `redis-data`, healthcheck `redis-cli ping` (per `phase-03-videos/TD-03`)
3. Adicionar `minio` e `redis` (`condition: service_healthy`) ao `depends_on` de `nestjs-api` e declarar os volumes nomeados
4. Atualizar `nestjs-project/CLAUDE.md` → "Environment Startup Verification" com os checks de prontidão `docker compose exec redis redis-cli ping` (espera `PONG`) e `curl -f http://localhost:9000/minio/health/live`

**Tests:** _(empty — Infra)_

**Dependencies:** SI-03.1 — as variáveis `MINIO_*` vêm do `.env.example` criado lá

**Acceptance criteria:**

- `docker compose up -d` deixa `minio` e `redis` com status `healthy` em `docker compose ps`
- `docker compose exec redis redis-cli ping` responde `PONG`
- `curl -f http://localhost:9000/minio/health/live` retorna `200` a partir do host
- Os dados do MinIO persistem após `docker compose down` + `up -d` (volume `minio-data`)

---

### SI-03.3 — StorageModule: clients S3, StorageService e bootstrap do bucket

**Description:** Entrega a camada de object storage: os dois `S3Client` (servidor e público), um `StorageService` que encapsula todos os comandos e presigns usados na fase, e o bootstrap idempotente do bucket privado.

**Technical actions:**

1. Criar `src/storage/storage.clients.ts` — providers `S3_SERVER_CLIENT` (`S3_ENDPOINT`) e `S3_PUBLIC_CLIENT` (`S3_PUBLIC_ENDPOINT`), ambos com `region`, `credentials`, `forcePathStyle: true`, `requestChecksumCalculation: 'WHEN_REQUIRED'` e `responseChecksumValidation: 'WHEN_REQUIRED'`, injetando `storageConfig.KEY` (per `s3-client-library/TD-01`, `### Configuration & Infrastructure → S3 clients`)
2. Criar `src/storage/storage.service.ts` — `createMultipartUpload(key)`, `listAllParts(key, uploadId, maxParts?)` (laço `PartNumberMarker = NextPartNumberMarker` enquanto `IsTruncated`), `completeMultipartUpload(key, uploadId, parts)`, `abortMultipartUpload(key, uploadId)` (tolera `NoSuchUpload`), `headObject(key)` (retorna `null` em `NotFound`), `putObject(key, body, contentType)`, `deletePrefix(prefix)` (tolera ausência); todos com o client servidor (per `phase-03-videos/TD-02`, `TD-10`)
3. Adicionar ao `StorageService` os presigns: `presignUploadPart(key, uploadId, partNumber, expiresIn)`, `presignPublicGet(key, expiresIn, contentDisposition?)` (client público, `ResponseContentDisposition` quando informado) e `presignInternalGet(key, expiresIn)` (client servidor, para o worker) (per `phase-03-videos/TD-06`, `TD-09` revision, `s3-client-library/TD-01` revision)
4. Criar `src/storage/storage-bootstrap.service.ts` — `onApplicationBootstrap`: `HeadBucket` → `CreateBucket` em `NotFound` (tolera `BucketAlreadyOwnedByYou`); só com `S3_MANAGE_BUCKET_RULES=true` aplica `PutBucketCors` (`CORS_ALLOWED_ORIGIN`, `GET`/`PUT`/`HEAD`, `ExposeHeaders: ['ETag']`) e `PutBucketLifecycleConfiguration` (`AbortIncompleteMultipartUpload` 7 dias) (per `phase-03-videos/TD-01`, `TD-10` revisions)
5. Criar `src/storage/storage.module.ts` exportando `StorageService`; `StorageBootstrapService` é provider apenas quando o módulo é importado pela API (`StorageModule.forApi()` vs `StorageModule.forWorker()`), e registrar `StorageModule.forApi()` em `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration (MinIO real): multipart completo com upload de parte via `fetch` na URL presignada; `listAllParts` com `maxParts: 1` retorna todas as partes (força paginação); `presignPublicGet` com `Range` retorna `206`; download presignado devolve o `Content-Disposition` pedido; `headObject`/`abortMultipartUpload`/`deletePrefix` toleram ausência | `src/storage/storage.service.integration-spec.ts` |
| `StorageBootstrapService` | Integration (MinIO real): cria o bucket quando ausente; segunda execução não falha; com `S3_MANAGE_BUCKET_RULES=false` não chama CORS/lifecycle | `src/storage/storage-bootstrap.service.integration-spec.ts` |
| `StorageModule` | Unit: compilação de `forApi()` e `forWorker()` (sem `StorageBootstrapService` no worker) | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 — config e libs; SI-03.2 — MinIO rodando para os testes de integração

**Acceptance criteria:**

- Subir a API com o bucket inexistente cria `S3_BUCKET`; reiniciar a API não gera erro
- Um PUT do navegador (sem headers extras) em uma URL de `presignUploadPart` retorna `200` com header `ETag`
- Um GET com `Range: bytes=0-1023` em uma URL de `presignPublicGet` retorna `206` com 1024 bytes
- A URL de `presignPublicGet` começa com `S3_PUBLIC_ENDPOINT`; a de `presignInternalGet` começa com `S3_ENDPOINT`
- Um GET anônimo direto em `S3_PUBLIC_ENDPOINT/{bucket}/videos/...` sem assinatura retorna `403` (bucket privado)

---

### SI-03.4 — QueueModule e VideoProcessingProducer

**Description:** Conecta a aplicação ao Redis via `@nestjs/bullmq`, registra as filas `video-processing` e `video-maintenance` e entrega o producer idempotente do job `process-video`.

**Technical actions:**

1. Criar `src/queue/queue.constants.ts` — `VIDEO_PROCESSING_QUEUE = 'video-processing'`, `VIDEO_MAINTENANCE_QUEUE = 'video-maintenance'`, `PROCESS_VIDEO_JOB = 'process-video'` (per `### Events/Messages`)
2. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` com `connection: { host: REDIS_HOST, port: REDIS_PORT }` via `queueConfig.KEY` e `BullModule.registerQueue` das duas filas, exportando `BullModule`; registrar em `AppModule` (per `phase-03-videos/TD-03`, library-refs → @nestjs/bullmq)
3. Criar `src/videos/processing/video-processing.producer.ts` — `enqueue(videoId)`: `queue.add(PROCESS_VIDEO_JOB, { videoId }, { jobId: videoId, attempts: VIDEO_PROCESSING_ATTEMPTS, backoff: { type: 'exponential', delay: VIDEO_PROCESSING_BACKOFF_MS }, removeOnComplete: true, removeOnFail: { count: 1000 } })` (per `phase-03-videos/TD-03` revision, `TD-11`)
4. Adicionar ao producer `requeue(videoId)`: `queue.getJob(videoId)` → se o job está `failed`, `job.remove()` e depois `enqueue`; se não existe, `enqueue`; se está `waiting`/`delayed`/`active`, não faz nada (per `phase-03-videos/TD-10` revision, `TD-11` revisions)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Integration (Redis real): job com `jobId = videoId`, `attempts` e `backoff` configurados; dois `enqueue` geram um job; `requeue` com job falho remove e readiciona; `requeue` com job em espera não duplica | `src/videos/processing/video-processing.producer.integration-spec.ts` |
| `QueueModule` | Unit: compilação com `BullModule.forRootAsync` e as duas filas | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.1 — `queueConfig` e libs; SI-03.2 — Redis rodando

**Acceptance criteria:**

- Dois `enqueue` do mesmo `videoId` deixam exatamente um job `process-video` na fila `video-processing`
- O job criado tem `id = videoId`, `attempts = VIDEO_PROCESSING_ATTEMPTS` e backoff exponencial com `VIDEO_PROCESSING_BACKOFF_MS`
- `requeue` de um vídeo cujo job está no conjunto `failed` deixa um job novo em espera com o mesmo `id`
- A API sobe conectada ao Redis pelo host `redis` (nome de serviço Compose)

---

### SI-03.5 — Entidade Video e migration com constraints

**Description:** Cria a tabela `videos` exatamente como `### Data Model → Video`, com o enum de status, os CHECKs nomeados, a FK `ON DELETE RESTRICT` e os índices, para que as regras de integridade valham no banco e não só no código.

**Technical actions:**

1. Criar `src/videos/video-status.enum.ts` (`VideoStatus`: `draft`, `processing`, `ready`, `failed`) e `src/videos/failure-reason.enum.ts` (`FailureReason`: `UNREADABLE_MEDIA`, `UNSUPPORTED_CODEC`, `NO_VIDEO_STREAM`, `PROCESSING_FAILED`) (per `phase-03-videos/TD-08`, `accepted-upload-formats/TD-01` revision)
2. Criar `src/videos/entities/video.entity.ts` — todas as colunas da tabela `### Data Model → Video` com nomes, tipos e nulabilidade verbatim; `@ManyToOne(() => Channel, { onDelete: 'RESTRICT' })` com `@JoinColumn({ name: 'channel_id' })`; `bigint` mapeado com transformer para `number` (per `phase-03-videos/TD-07`, `TD-08`)
3. Criar `src/database/migrations/{timestamp}-CreateVideos.ts` — enum `video_status`, tabela, FK `channel_id` `ON DELETE RESTRICT ON UPDATE NO ACTION`, os 7 CHECKs com os nomes e expressões de `### Data Model → CHECK constraints`, índice único em `public_id`, btree em `channel_id` e em (`status`, `last_upload_activity_at`); `down` desfaz tudo na ordem inversa
4. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e registrar em `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` entity + migration | Integration (DB real): defaults (`status = draft`, `last_upload_activity_at`); unique `public_id`; cada CHECK rejeita a linha inválida (`failure_reason` sem `failed`, `failed` sem reason, reason fora do catálogo, `ready` sem metadados/thumbnail/size, `draft` sem `upload_id`, `processing` com `upload_id`, `declared_size` > 10 GiB, `part_count` > 10000, `size_bytes ≠ declared_size`); apagar canal com vídeo falha por FK | `src/videos/entities/video.entity.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `npm run migration:run` cria `videos` com os 7 CHECKs e `npm run migration:revert` remove a tabela e o enum
- `INSERT` de vídeo `ready` com `thumbnail_key` nulo falha com violação de `chk_videos_ready_metadata`
- `UPDATE` para `status = 'failed'` sem `failure_reason` falha com violação de `chk_videos_failure_reason`
- `DELETE` de um canal que possui vídeo falha com violação da FK `channel_id`
- `INSERT` com `public_id` repetido falha com violação de unicidade

---

### SI-03.6 — Regras de domínio puras: formatos, título, Content-Disposition, public id e exceções

**Description:** Reúne em funções puras as regras de domínio da fase, testáveis sem I/O, e as exceções do Error Catalog, para que os serviços apenas as orquestrem.

**Technical actions:**

1. Criar `src/videos/exceptions/` — `VideoNotFoundException` (404 `VIDEO_NOT_FOUND`), `InvalidVideoStatusException` (409 `INVALID_VIDEO_STATUS`), `UnsupportedFormatException` (415 `UNSUPPORTED_FORMAT`), `InvalidUploadPartsException` (400 `INVALID_UPLOAD_PARTS`), `UploadSizeMismatchException` (422 `UPLOAD_SIZE_MISMATCH`), todas estendendo `DomainException` (per `phase-02-auth/TD-07`, `### Error Catalog`)
2. Criar `src/videos/domain/upload-format.policy.ts` — `assertAcceptedFormat(filename, contentType)`: `content_type` (minúsculo) em {`video/mp4`, `video/quicktime`, `video/webm`}, extensão (case-insensitive) em {`.mp4`, `.m4v`, `.mov`, `.webm`} e o par compatível; senão lança `UnsupportedFormatException` (per `accepted-upload-formats/TD-01` revision, `#### Validation Rules — videos`)
3. Criar `src/videos/domain/video-title.ts` — `resolveTitle(title?, filename)`: título aparado quando informado; senão o filename sem a última extensão, ou o filename inteiro quando isso resulta vazio (per `phase-03-videos/TD-08` revision)
4. Criar `src/videos/domain/content-disposition.ts` — `buildAttachmentDisposition(originalFilename, contentType)` aplicando sanitização, fallback ASCII e `filename*=UTF-8''` conforme `#### GET /videos/:id/download-url` (per `phase-03-videos/TD-06`)
5. Criar `src/videos/domain/public-id.ts` — `generatePublicId()` com `randomBytes(8).toString('base64url')` e `isPublicId(value)` (`/^[A-Za-z0-9_-]{11}$/`) (per `phase-03-videos/TD-07`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `assertAcceptedFormat` | Unit: aceita os 4 pares válidos (incl. `.M4V` maiúsculo); rejeita HEVC-only types, `.avi`, `video/mp4` com `.mov` | `src/videos/domain/upload-format.policy.spec.ts` |
| `resolveTitle` | Unit: título informado, default sem extensão, `.mp4` → `.mp4`, nome com vários pontos | `src/videos/domain/video-title.spec.ts` |
| `buildAttachmentDisposition` | Unit: nome ASCII, nome com acentos/emoji (fallback `_` + `filename*` codificado), path traversal (`../../x.mp4`), aspas e controles removidos, nome vazio → `video.mp4` | `src/videos/domain/content-disposition.spec.ts` |
| `generatePublicId` / `isPublicId` | Unit: 11 caracteres base64url; rejeita 10/12 caracteres e `+`/`/` | `src/videos/domain/public-id.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `assertAcceptedFormat('clip.m4v', 'video/mp4')` passa e `assertAcceptedFormat('clip.mov', 'video/mp4')` lança `UNSUPPORTED_FORMAT`
- `buildAttachmentDisposition('vídeo final.mp4', 'video/mp4')` retorna `attachment; filename="v_deo final.mp4"; filename*=UTF-8''v%C3%ADdeo%20final.mp4`
- `buildAttachmentDisposition('../../etc/passwd"\n.mp4', ...)` não contém `/`, `"` nem caracteres de controle
- `resolveTitle(undefined, 'Minhas férias.2026.mp4')` retorna `Minhas férias.2026`

---

### SI-03.7 — Endpoint POST /videos (início do upload)

**Route:** POST /videos
**Test Specs:** see `nestjs-project/specs/videos-create.plan.md`
**Authorization:** Authenticated (cria o vídeo no canal do usuário)

**Description:** Pré-cadastra o vídeo como rascunho e abre o multipart upload, devolvendo o plano de partes que o cliente usa para enviar até 10GB direto ao storage.

**Technical actions:**

1. Adicionar `findByUserId(userId): Promise<Channel | null>` em `src/channels/channels.service.ts` (leitura de canal fica no `ChannelsModule`, que passa a exportar `ChannelsService`)
2. Criar `src/videos/dto/start-upload.dto.ts` — `filename` (`@IsString`, 1–255), `size` (`@IsInt`, 1–10737418240), `content_type` (`@IsString`, `@IsNotEmpty`, sem allowlist), `title` (`@IsOptional`, `@IsString`, 1–255 após trim), com `@ApiProperty` (per `#### Validation Rules — videos`, `openapi-docs-nestjs/TD-01`)
3. Criar `src/videos/video-upload.service.ts` → `startUpload(userId, dto)`: `assertAcceptedFormat`; canal do usuário; gerar `id` (uuid) e `storage_key = videos/{id}/original`; `part_size = UPLOAD_PART_SIZE_BYTES`, `part_count = ceil(size / part_size)`; `createMultipartUpload`; inserir a linha `draft` com `upload_id`, `title = resolveTitle(...)` e `public_id` (regenera em violação de unicidade, até 5 tentativas); se o insert falhar, `abortMultipartUpload` (per `phase-03-videos/TD-02`, `TD-07`, `TD-08`)
4. Criar `src/videos/videos.controller.ts` com `POST /videos` → `201` `{ id, title, status, part_size, part_count }` e decorators `@ApiOperation` (incluindo a limitação HEVC), `@ApiBody`, `@ApiResponse` para `201`/`400`/`401`/`415` com `ApiErrorEnvelope` (per `### API Contracts → POST /videos`)
5. Registrar em `VideosModule` os imports `StorageModule`, `ChannelsModule`, `QueueModule` e os providers `VideoUploadService`, `VideoProcessingProducer`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService.startUpload` | Unit (mocks): formato inválido não chama storage; colisão de `public_id` regenera; falha do insert aborta o multipart; `part_count` para tamanhos limite (1 byte, múltiplo exato, 10 GiB) | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService.startUpload` | Integration (DB + MinIO reais): linha `draft` persistida com `upload_id`, `storage_key`, `part_size`, `part_count`, título default; multipart aberto existe no MinIO | `src/videos/video-upload.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: retorna o canal do usuário e `null` para usuário sem canal | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.3 — `StorageService`; SI-03.4 — `QueueModule` importado pelo módulo; SI-03.5 — entidade; SI-03.6 — regras e exceções

**Acceptance criteria:**

- `POST /videos` autenticado com `{ filename: "a.mp4", size: 33554433, content_type: "video/mp4" }` retorna `201` com `status: "draft"`, `title: "a"`, `part_size: 16777216`, `part_count: 3` e `id` de 11 caracteres
- `POST /videos` com `content_type: "video/x-msvideo"` retorna `415` com `error: "UNSUPPORTED_FORMAT"`, sem criar linha nem multipart
- `POST /videos` com `size: 10737418241` retorna `400` (validation error)
- `POST /videos` sem token retorna `401`
- `POST /videos` com `title: "Meu vídeo"` persiste `title = "Meu vídeo"`

---

### SI-03.8 — Endpoint POST /videos/:id/upload/parts (assinatura de partes)

**Route:** POST /videos/:id/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts-sign.plan.md`
**Authorization:** Owner (`draft` only)

**Description:** Assina URLs de `UploadPart` com o client público para as partes pedidas e registra atividade do upload, permitindo envio direto e retomável ao storage.

**Technical actions:**

1. Criar `src/videos/video-access.service.ts` → `findOwnedOrFail(publicId, userId)`: `isPublicId` falso, vídeo inexistente ou canal de outro usuário → `VideoNotFoundException` (per `### Authorization Matrix`)
2. Criar `src/videos/dto/sign-parts.dto.ts` — `part_numbers`: `@IsArray`, `@ArrayMinSize(1)`, `@ArrayMaxSize(100)`, `@ArrayUnique`, `@IsInt({ each: true })`, `@Min(1, { each: true })`
3. Adicionar `VideoUploadService.signParts(userId, publicId, partNumbers)`: dono; `status ≠ draft` → `InvalidVideoStatusException`; número > `part_count` → `InvalidUploadPartsException`; `presignUploadPart` por parte com `UPLOAD_PART_URL_TTL_SECONDS`; atualizar `last_upload_activity_at = now()` (per `phase-03-videos/TD-02`, `TD-10` revision)
4. Adicionar a rota no `VideosController` → `200` `{ parts: [{ part_number, url }], expires_in }`, com `@ApiParam('id')` e `@ApiResponse` para `200`/`400`/`401`/`404`/`409` (per `### API Contracts → POST /videos/:id/upload/parts`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoAccessService.findOwnedOrFail` | Unit (mock repo): id malformado, inexistente e de outro dono → `VIDEO_NOT_FOUND`; dono → vídeo | `src/videos/video-access.service.spec.ts` |
| `VideoUploadService.signParts` | Unit (mocks): status ≠ draft → 409; parte > `part_count` → 400 `INVALID_UPLOAD_PARTS`; atualiza atividade | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService.signParts` | Integration (DB + MinIO reais): URL assinada aceita `PUT` da parte e retorna `ETag`; `last_upload_activity_at` avança | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — vídeo `draft`, controller e módulo

**Acceptance criteria:**

- `POST /videos/:id/upload/parts` do dono com `{ part_numbers: [1, 2] }` retorna `200` com duas URLs começando com `S3_PUBLIC_ENDPOINT` e `expires_in: 3600`
- O mesmo pedido por outro usuário autenticado retorna `404` com `error: "VIDEO_NOT_FOUND"`
- `part_numbers: [4]` em vídeo com `part_count: 3` retorna `400` com `error: "INVALID_UPLOAD_PARTS"`
- Pedido para vídeo em `processing` retorna `409` com `error: "INVALID_VIDEO_STATUS"`
- `part_numbers` com 101 itens retorna `400` (validation error)

---

### SI-03.9 — Endpoint GET /videos/:id/upload/parts (retomada do upload)

**Route:** GET /videos/:id/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts-list.plan.md`
**Authorization:** Owner (`draft` only)

**Description:** Lista as partes já armazenadas, paginando `ListParts` internamente, para que o cliente retome um upload interrompido enviando só o que falta.

**Technical actions:**

1. Adicionar `VideoUploadService.listUploadedParts(userId, publicId)`: dono; `status ≠ draft` → `InvalidVideoStatusException`; `StorageService.listAllParts(storage_key, upload_id)`; mapear para `{ part_number, etag, size }` em ordem crescente (per `phase-03-videos/TD-02`, `s3-client-library/TD-01`)
2. Adicionar a rota no `VideosController` → `200` `{ parts, part_size, part_count }`, com `@ApiParam('id')` e `@ApiResponse` para `200`/`401`/`404`/`409` (per `### API Contracts → GET /videos/:id/upload/parts`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService.listUploadedParts` | Unit (mocks): status ≠ draft → 409; mapeia e ordena as partes | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService.listUploadedParts` | Integration (DB + MinIO reais): após enviar partes 1 e 3, retorna exatamente `[1, 3]` com `etag` e `size` | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.8 — `VideoAccessService` e envio de partes

**Acceptance criteria:**

- Após enviar as partes 1 e 3, `GET /videos/:id/upload/parts` do dono retorna `200` com `parts` contendo `part_number` 1 e 3 (nessa ordem), `part_size` e `part_count`
- Upload sem partes enviadas retorna `200` com `parts: []`
- Pedido de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- Pedido para vídeo em `processing` retorna `409` com `error: "INVALID_VIDEO_STATUS"`

---

### SI-03.10 — Endpoint POST /videos/:id/upload/complete (conclusão e enfileiramento)

**Route:** POST /videos/:id/upload/complete
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Owner (`draft`, ou `processing` para reenfileirar)

**Description:** Fecha o multipart upload, confere o tamanho real, move o vídeo para `processing` e enfileira o processamento, de forma idempotente e com recuperação de enqueue perdido.

**Technical actions:**

1. Criar `src/videos/dto/complete-upload.dto.ts` — `parts`: `@IsArray`, `@ArrayMinSize(1)`, `@ArrayMaxSize(10000)`, `@ValidateNested({ each: true })` com `part_number` (`@IsInt`, `@Min(1)`) e `etag` (`@IsString`, `@IsNotEmpty`) — só forma, sem checar `1..part_count`
2. Adicionar `VideoUploadService.completeUpload(userId, publicId, parts)` seguindo `#### POST /videos/:id/upload/complete → Behavior`: `processing` → `producer.enqueue` e retorna; `ready`/`failed` → `InvalidVideoStatusException`; `draft` → exigir exatamente `1..part_count` em ordem (senão `InvalidUploadPartsException` sem chamar storage) (per `phase-03-videos/TD-10` revisions)
3. No mesmo método: `completeMultipartUpload`; em `NoSuchUpload`, `headObject(storage_key)` — presente segue, ausente → `InvalidUploadPartsException`; `InvalidPart`/`InvalidPartOrder` → `InvalidUploadPartsException`; `headObject` com tamanho ≠ `declared_size` → `deletePrefix(videos/{id}/)` + `DELETE` da linha + `UploadSizeMismatchException` (per `phase-03-videos/TD-10`)
4. No mesmo método: `UPDATE videos SET status = 'processing', size_bytes = :size, upload_id = NULL WHERE id = :id AND status = 'draft'`; após o commit, `producer.enqueue(id)`; 0 linhas afetadas (corrida) → reler e tratar como `processing` (per `phase-03-videos/TD-08`, `TD-03` revision)
5. Adicionar a rota no `VideosController` → `202` `{ id, status: "processing" }` com `@HttpCode(202)`, `@ApiBody`, `@ApiResponse` para `202`/`400`/`401`/`404`/`409`/`422` (per `### API Contracts → POST /videos/:id/upload/complete`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadService.completeUpload` | Unit (mocks): lista ≠ `1..part_count` → 400 sem chamar storage; `processing` → reenfileira e 202; `ready`/`failed` → 409; `NoSuchUpload` com original presente segue; `NoSuchUpload` sem original → 400; tamanho divergente apaga objetos e linha e lança 422; enqueue chamado só após o update | `src/videos/video-upload.service.spec.ts` |
| `VideoUploadService.completeUpload` | Integration (DB + MinIO + Redis reais): upload real de 2 partes → `processing`, `size_bytes` preenchido, `upload_id` nulo, job `process-video` com `jobId = videoId`; segunda chamada retorna o mesmo resultado sem duplicar o job; tamanho divergente remove linha e objeto | `src/videos/video-upload.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — `VideoProcessingProducer`; SI-03.9 — fluxo de partes completo

**Acceptance criteria:**

- `POST /videos/:id/upload/complete` do dono com `parts` exatamente `1..part_count` e ETags corretos retorna `202` com `status: "processing"` e um job `process-video` com `id = videoId` na fila
- Repetir a mesma chamada retorna `202` com `status: "processing"` e continua havendo um único job
- `parts` sem a parte 2 retorna `400` com `error: "INVALID_UPLOAD_PARTS"` e o vídeo continua `draft`
- Objeto final com tamanho diferente de `declared_size` retorna `422` com `error: "UPLOAD_SIZE_MISMATCH"`; depois disso o vídeo não existe no banco e `videos/{id}/original` não existe no bucket
- Chamada para vídeo `ready` retorna `409` com `error: "INVALID_VIDEO_STATUS"`
- Vídeo em `processing` sem job na fila volta a ter o job após nova chamada de `complete`

---

### SI-03.11 — Entrypoint do worker e serviço video-worker

**Description:** Cria o segundo processo do mesmo codebase, sem servidor HTTP, com FFmpeg na imagem, e o sobe como serviço Compose junto com o restante do backend.

**Technical actions:**

1. Criar `src/worker/worker.module.ts` — importa `ConfigModule` (mesmo schema Joi e namespaces), `TypeOrmModule.forRootAsync` (mesma `databaseConfig`), `QueueModule`, `StorageModule.forWorker()` e `TypeOrmModule.forFeature([Video])`; não importa `AuthModule`, `MailModule`, controllers nem `StorageBootstrapService` (per `phase-03-videos/TD-04`, Inherited Conventions de phase 01)
2. Criar `src/main.worker.ts` — `NestFactory.createApplicationContext(WorkerModule)` com `enableShutdownHooks()` (per `phase-03-videos/TD-04`)
3. Criar `Dockerfile.worker` — mesma base `node:25.6.0-slim` do `Dockerfile.dev` + `apt install -y ffmpeg` (Debian), mesmo `WORKDIR`/`USER` (per `phase-03-videos/TD-09`)
4. Adicionar scripts `start:worker` (`node dist/main.worker`) e `start:worker:dev` (`nest start --watch --entryFile main.worker`) em `package.json`, e o serviço `video-worker` em `compose.yaml` conforme `### Configuration & Infrastructure → Docker Compose` (build `Dockerfile.worker`, mount do projeto, `command: npm run start:worker:dev`, `depends_on` `db`/`minio`/`redis` healthy)
5. Atualizar `nestjs-project/CLAUDE.md` — serviço `video-worker`, `docker compose logs video-worker`, e a regra de que specs que usam FFmpeg rodam em `docker compose exec video-worker` (único container com o binário)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `WorkerModule` | Unit: compila sem módulos HTTP-only (`AuthModule`, `MailModule`, controllers ausentes) e sem `StorageBootstrapService` | `src/worker/worker.module.spec.ts` |

**Dependencies:** SI-03.3 — `StorageModule.forWorker()`; SI-03.4 — `QueueModule`; SI-03.5 — entidade

**Acceptance criteria:**

- `docker compose up -d` sobe `video-worker` junto com `nestjs-api`, `db`, `minio` e `redis`
- `docker compose exec video-worker ffprobe -version` e `ffmpeg -version` executam com sucesso
- `docker compose logs video-worker` mostra o contexto Nest inicializado sem abrir porta HTTP
- Parar `redis` faz o worker registrar erro de conexão e reconectar quando `redis` volta, sem reiniciar o container

---

### SI-03.12 — Wrapper tipado de ffprobe/ffmpeg e classificação de mídia

**Description:** Encapsula as chamadas a `ffprobe` e `ffmpeg` via `node:child_process` e traduz o resultado em metadados ou em um `failure_reason` permanente, sem baixar o arquivo original.

**Technical actions:**

1. Criar `src/worker/media/ffmpeg.runner.ts` — `run(binary, args, timeoutMs)` com `spawn` (sem shell), coleta de stdout/stderr, timeout com `SIGKILL` e erro tipado `FfmpegExecutionError` (exit code + stderr resumido) (per `phase-03-videos/TD-09`)
2. Criar `src/worker/media/media-probe.service.ts` — `probe(url)`: `ffprobe -v error -print_format json -show_format -show_streams <url>`; parse para `{ formatNames, durationSeconds, video?: { codec, width, height }, audio?: { codec } }`; falha de parse/exit ≠ 0 em arquivo ilegível → `MediaUnreadableError` (per `phase-03-videos/TD-09` revisions)
3. Criar `src/worker/media/media-classifier.ts` — `classify(probeResult)`: sem stream de vídeo → `NO_VIDEO_STREAM`; container fora de MP4/MOV/WebM, vídeo fora de `h264`/`vp8`/`vp9`/`av1` ou áudio fora de `aac`/`mp3`/`opus`/`vorbis` → `UNSUPPORTED_CODEC` (HEVC incluído); senão `ok` (per `accepted-upload-formats/TD-01` revision)
4. Criar `src/worker/media/thumbnail.service.ts` — `extractFrame(url, atSeconds, outPath)`: `ffmpeg -ss <t> -i <url> -frames:v 1 -vf scale=-2:720 -q:v 3 -y <out.jpg>` em arquivo temporário (`os.tmpdir()`), com `t = min(1, duration / 2)` (per `phase-03-videos/TD-09`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `classify` | Unit: H.264+AAC/MP4 ok; VP9+Opus/WebM ok; AV1 sem áudio ok; HEVC → `UNSUPPORTED_CODEC`; `mpeg4` → `UNSUPPORTED_CODEC`; só áudio → `NO_VIDEO_STREAM` | `src/worker/media/media-classifier.spec.ts` |
| `MediaProbeService`, `ThumbnailService` | Integration (FFmpeg real, no `video-worker`): fixtures gerados no `beforeAll` com `ffmpeg -f lavfi` (H.264 MP4 de 2s, `mpeg4`, só áudio) e um arquivo de bytes aleatórios; `probe` via URL presignada do MinIO retorna duração/dimensões/codecs; bytes aleatórios → `MediaUnreadableError`; thumbnail gera JPEG válido | `src/worker/media/media-probe.integration-spec.ts` |

**Dependencies:** SI-03.11 — imagem com FFmpeg; SI-03.3 — URL presignada interna para o teste

**Acceptance criteria:**

- `probe` de um MP4 H.264 320x240 de 2s retorna `durationSeconds ≈ 2`, `width = 320`, `height = 240`, `video.codec = "h264"`
- `probe` de um arquivo de bytes aleatórios lança `MediaUnreadableError`
- `classify` de um arquivo HEVC retorna `UNSUPPORTED_CODEC`
- `extractFrame` produz um JPEG decodificável a partir da URL presignada, sem gravar o vídeo original no disco do worker
- Um processo `ffprobe` que excede o timeout é encerrado e gera `FfmpegExecutionError`

---

### SI-03.13 — VideoProcessor: metadados, thumbnail e política de falha

**Description:** Consome `process-video` no worker: extrai metadados, gera e grava a thumbnail, leva o vídeo a `ready`, e classifica falhas em permanentes ou transitórias com retries.

**Technical actions:**

1. Criar `src/worker/video.processor.ts` — `@Processor(VIDEO_PROCESSING_QUEUE, { concurrency: VIDEO_WORKER_CONCURRENCY })` estendendo `WorkerHost`; `process(job)` relê o vídeo por `job.data.videoId` e retorna sem trabalho se não existir ou `status ≠ processing` (per `phase-03-videos/TD-03`, `TD-04`, library-refs → @nestjs/bullmq)
2. Em `process`: `presignInternalGet(storage_key, WORKER_MEDIA_URL_TTL_SECONDS)`; `probe`; `classify`; `extractFrame` para arquivo temporário; `putObject(videos/{id}/thumbnail.jpg, ..., 'image/jpeg')`; remover o temporário em `finally` (per `phase-03-videos/TD-09` revisions, `TD-05` C)
3. Em `process`: `UPDATE ... SET status = 'ready', duration_seconds, width, height, video_codec, audio_codec, thumbnail_key WHERE id = :id AND status = 'processing'` (per `phase-03-videos/TD-08`)
4. Tratamento de erro em `process`: `MediaUnreadableError` → `UNREADABLE_MEDIA`, `classify` ≠ ok → `UNSUPPORTED_CODEC`/`NO_VIDEO_STREAM`, ambos gravam `processing → failed` com o reason e lançam `UnrecoverableError`; qualquer outro erro, quando `job.attemptsMade + 1 >= job.opts.attempts`, grava `failed` com `PROCESSING_FAILED` e relança; antes disso só relança (per `phase-03-videos/TD-11`, `### Events/Messages → process-video`)
5. Registrar `VideoProcessor`, `MediaProbeService`, `ThumbnailService` e `FfmpegRunner` em `WorkerModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit (mocks): vídeo fora de `processing` não faz nada; ilegível → `failed`/`UNREADABLE_MEDIA` + `UnrecoverableError`; codec inválido → `UNSUPPORTED_CODEC`; erro transitório antes da última tentativa só relança; na última tentativa grava `PROCESSING_FAILED`; temporário removido em sucesso e erro | `src/worker/video.processor.spec.ts` |
| `VideoProcessor` | Integration (DB + MinIO + Redis + FFmpeg reais, no `video-worker`): fixture H.264 enviado ao bucket e job enfileirado → vídeo `ready` com metadados e `thumbnail_key`, JPEG presente no bucket; fixture `mpeg4` → `failed` com `UNSUPPORTED_CODEC` e job sem retries | `src/worker/video.processor.integration-spec.ts` |

**Dependencies:** SI-03.10 — vídeos chegam a `processing` com job; SI-03.12 — probe, classificação e thumbnail

**Acceptance criteria:**

- Após `complete` de um MP4 H.264 válido, o vídeo chega a `ready` com `duration_seconds`, `width`, `height`, `video_codec` e `thumbnail_key = videos/{id}/thumbnail.jpg` preenchidos
- `videos/{id}/thumbnail.jpg` existe no bucket com `Content-Type: image/jpeg`
- Um vídeo HEVC termina `failed` com `failure_reason = UNSUPPORTED_CODEC` após uma única tentativa
- Um arquivo ilegível termina `failed` com `failure_reason = UNREADABLE_MEDIA` após uma única tentativa
- Com o storage indisponível durante todas as tentativas, o vídeo termina `failed` com `failure_reason = PROCESSING_FAILED` após `VIDEO_PROCESSING_ATTEMPTS` tentativas
- Reentregar o job de um vídeo já `ready` não altera a linha

---

### SI-03.14 — Endpoint GET /videos/:id (metadados públicos)

**Route:** GET /videos/:id
**Test Specs:** see `nestjs-project/specs/videos-get.plan.md`
**Authorization:** Anonymous (`ready` only; qualquer outro status → 404 para todos, inclusive o dono)

**Description:** Expõe anonimamente os metadados de um vídeo `ready` pela URL única, com a thumbnail como URL presignada de curta duração.

**Technical actions:**

1. Criar `src/videos/video-media.service.ts` → `findReadyOrFail(publicId)`: `isPublicId` falso, inexistente ou `status ≠ ready` → `VideoNotFoundException`, sem considerar o chamador (per `phase-03-videos/TD-06` revision — AMB-2)
2. Adicionar `VideoMediaService.getPublicMetadata(publicId)` → `{ id, title, status, duration_seconds, width, height, thumbnail_url, created_at }`, com `thumbnail_url = presignPublicGet(thumbnail_key, MEDIA_URL_TTL_SECONDS)` (per `phase-03-videos/TD-01`, `TD-06`)
3. Adicionar a rota `@Public()` no `VideosController` com `@ApiParam('id')` e `@ApiResponse` para `200`/`404` (per `### API Contracts → GET /videos/:id`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoMediaService` | Unit (mocks): `draft`/`processing`/`failed` → `VIDEO_NOT_FOUND`; id malformado → `VIDEO_NOT_FOUND`; `ready` → corpo com `thumbnail_url` | `src/videos/video-media.service.spec.ts` |
| `VideoMediaService.getPublicMetadata` | Integration (DB + MinIO reais): vídeo `ready` semeado com thumbnail no bucket → `thumbnail_url` baixa o JPEG | `src/videos/video-media.service.integration-spec.ts` |

**Dependencies:** SI-03.7 — controller e módulo; SI-03.13 — vídeos `ready` com thumbnail

**Acceptance criteria:**

- `GET /videos/:id` anônimo de um vídeo `ready` retorna `200` com `title`, `duration_seconds`, `width`, `height` e `thumbnail_url` iniciando em `S3_PUBLIC_ENDPOINT`
- `GET /videos/:id` de um vídeo `processing` retorna `404` com `error: "VIDEO_NOT_FOUND"`, inclusive quando chamado com o token do dono
- `GET /videos/abc` retorna `404` com `error: "VIDEO_NOT_FOUND"`
- A resposta não contém `channel_id`, `storage_key`, `upload_id` nem o `id` interno (uuid)

---

### SI-03.15 — Endpoint GET /videos/:id/playback-url (streaming)

**Route:** GET /videos/:id/playback-url
**Test Specs:** see `nestjs-project/specs/videos-playback-url.plan.md`
**Authorization:** Anonymous (`ready` only; qualquer outro status → 404 para todos, inclusive o dono)

**Description:** Emite a URL presignada do original para reprodução no navegador via HTTP Range, sem que os bytes passem pela API.

**Technical actions:**

1. Adicionar `VideoMediaService.getPlaybackUrl(publicId)`: `findReadyOrFail`; `presignPublicGet(storage_key, MEDIA_URL_TTL_SECONDS)` → `{ url, expires_in }` (per `phase-03-videos/TD-05` C, `TD-06`)
2. Adicionar a rota `@Public()` no `VideosController` com `@ApiParam('id')` e `@ApiResponse` para `200`/`404` (per `### API Contracts → GET /videos/:id/playback-url`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoMediaService.getPlaybackUrl` | Unit (mocks): status ≠ ready → `VIDEO_NOT_FOUND`; TTL de `MEDIA_URL_TTL_SECONDS` | `src/videos/video-media.service.spec.ts` |
| `VideoMediaService.getPlaybackUrl` | Integration (DB + MinIO reais): GET na URL com `Range: bytes=0-99` retorna `206` com 100 bytes do original | `src/videos/video-media.service.integration-spec.ts` |

**Dependencies:** SI-03.14 — `VideoMediaService.findReadyOrFail`

**Acceptance criteria:**

- `GET /videos/:id/playback-url` anônimo de um vídeo `ready` retorna `200` com `url` iniciando em `S3_PUBLIC_ENDPOINT` e `expires_in: 900`
- Um GET na `url` com `Range: bytes=0-99` retorna `206` e `Content-Range: bytes 0-99/{size_bytes}`
- `GET /videos/:id/playback-url` de um vídeo `failed` retorna `404` com `error: "VIDEO_NOT_FOUND"`, inclusive com o token do dono

---

### SI-03.16 — Endpoint GET /videos/:id/download-url (download)

**Route:** GET /videos/:id/download-url
**Test Specs:** see `nestjs-project/specs/videos-download-url.plan.md`
**Authorization:** Anonymous (`ready` only; qualquer outro status → 404 para todos, inclusive o dono)

**Description:** Emite a URL presignada de download com `Content-Disposition: attachment` e nome de arquivo sanitizado e codificado em UTF-8.

**Technical actions:**

1. Adicionar `VideoMediaService.getDownloadUrl(publicId)`: `findReadyOrFail`; `buildAttachmentDisposition(original_filename, content_type)`; `presignPublicGet(storage_key, MEDIA_URL_TTL_SECONDS, disposition)` → `{ url, expires_in }` (per `phase-03-videos/TD-06`)
2. Adicionar a rota `@Public()` no `VideosController` com `@ApiParam('id')` e `@ApiResponse` para `200`/`404` (per `### API Contracts → GET /videos/:id/download-url`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoMediaService.getDownloadUrl` | Unit (mocks): status ≠ ready → `VIDEO_NOT_FOUND`; disposition construída a partir de `original_filename` | `src/videos/video-media.service.spec.ts` |
| `VideoMediaService.getDownloadUrl` | Integration (DB + MinIO reais): GET na URL de um vídeo com `original_filename = "vídeo final.mp4"` responde `Content-Disposition` com `filename="v_deo final.mp4"` e `filename*=UTF-8''v%C3%ADdeo%20final.mp4` | `src/videos/video-media.service.integration-spec.ts` |

**Dependencies:** SI-03.6 — `buildAttachmentDisposition`; SI-03.15 — padrão de URL de mídia

**Acceptance criteria:**

- `GET /videos/:id/download-url` anônimo de um vídeo `ready` retorna `200` com `url` e `expires_in: 900`
- Um GET na `url` retorna `200` com `Content-Disposition` começando com `attachment;` e contendo `filename*=UTF-8''`
- Um vídeo enviado como `../x"y.mp4` gera `Content-Disposition` sem `/` nem `"` dentro do nome
- `GET /videos/:id/download-url` de um vídeo `draft` retorna `404` com `error: "VIDEO_NOT_FOUND"`, inclusive com o token do dono

---

### SI-03.17 — Endpoint GET /videos/:id/status (acompanhamento pelo dono)

**Route:** GET /videos/:id/status
**Test Specs:** see `nestjs-project/specs/videos-status.plan.md`
**Authorization:** Owner (qualquer status)

**Description:** Permite ao dono acompanhar o ciclo de processamento de qualquer vídeo seu, já que os endpoints públicos escondem vídeos não `ready`.

**Technical actions:**

1. Criar `src/videos/video-lifecycle.service.ts` → `getStatus(userId, publicId)`: `findOwnedOrFail`; retorna `{ id, title, status, failure_reason, updated_at }` (per `phase-03-videos/TD-08`, `TD-06` revision)
2. Adicionar a rota no `VideosController` com `@ApiParam('id')` e `@ApiResponse` para `200`/`401`/`404` (per `### API Contracts → GET /videos/:id/status`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoLifecycleService.getStatus` | Unit (mocks): mapeia cada status e `failure_reason`; não dono → `VIDEO_NOT_FOUND` | `src/videos/video-lifecycle.service.spec.ts` |

**Dependencies:** SI-03.8 — `VideoAccessService`

**Acceptance criteria:**

- `GET /videos/:id/status` do dono de um vídeo `draft` retorna `200` com `status: "draft"` e `failure_reason: null`
- `GET /videos/:id/status` do dono de um vídeo `failed` retorna `failure_reason` com o código gravado (ex.: `"UNSUPPORTED_CODEC"`)
- O mesmo pedido de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`
- Sem token retorna `401`

---

### SI-03.18 — Endpoint POST /videos/:id/reprocess

**Route:** POST /videos/:id/reprocess
**Test Specs:** see `nestjs-project/specs/videos-reprocess.plan.md`
**Authorization:** Owner (`failed` + `PROCESSING_FAILED`, ou `processing`)

**Description:** Permite ao dono reprocessar uma falha transitória ou recuperar um vídeo preso em `processing`, recusando falhas permanentes que se repetiriam.

**Technical actions:**

1. Adicionar `VideoLifecycleService.reprocess(userId, publicId)`: `findOwnedOrFail`; `processing` → `producer.requeue(id)`; `failed` com `PROCESSING_FAILED` → `UPDATE ... SET status = 'processing', failure_reason = NULL WHERE id = :id AND status = 'failed' AND failure_reason = 'PROCESSING_FAILED'`, depois `producer.requeue(id)` (remove o job falho e enfileira); qualquer outro caso → `InvalidVideoStatusException` (per `phase-03-videos/TD-11` revisions, `TD-10` revision, `TD-03` revision)
2. Adicionar a rota no `VideosController` → `202` `{ id, status: "processing" }` com `@HttpCode(202)` e `@ApiResponse` para `202`/`401`/`404`/`409` (per `### API Contracts → POST /videos/:id/reprocess`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoLifecycleService.reprocess` | Unit (mocks): `failed`+`PROCESSING_FAILED` → transição e `requeue`; `processing` → só `requeue`; `failed` com reason permanente, `draft` e `ready` → 409; update com 0 linhas → 409 | `src/videos/video-lifecycle.service.spec.ts` |
| `VideoLifecycleService.reprocess` | Integration (DB + Redis reais): vídeo `failed`/`PROCESSING_FAILED` com job falho `jobId = videoId` → status `processing`, `failure_reason` nulo, job novo em espera | `src/videos/video-lifecycle.service.integration-spec.ts` |

**Dependencies:** SI-03.4 — `requeue`; SI-03.17 — `VideoLifecycleService`

**Acceptance criteria:**

- `POST /videos/:id/reprocess` do dono para vídeo `failed` com `PROCESSING_FAILED` retorna `202` com `status: "processing"`; o vídeo fica com `failure_reason` nulo e há um job `process-video` em espera com `id = videoId`
- O mesmo pedido para vídeo `failed` com `UNSUPPORTED_CODEC` retorna `409` com `error: "INVALID_VIDEO_STATUS"` e o vídeo continua `failed`
- O pedido para vídeo `processing` sem job na fila retorna `202` e cria o job
- O pedido para vídeo `ready` retorna `409` com `error: "INVALID_VIDEO_STATUS"`
- O pedido de outro usuário retorna `404` com `error: "VIDEO_NOT_FOUND"`

---

### SI-03.19 — Jobs de manutenção: limpeza de rascunhos e reenfileiramento

**Description:** Agenda no worker as duas rotinas da fila `video-maintenance`: a remoção de rascunhos abandonados (com abort do multipart) e a recuperação de vídeos presos em `processing` sem job.

**Technical actions:**

1. Criar `src/worker/maintenance/maintenance.scheduler.ts` — `onApplicationBootstrap` chama `queue.upsertJobScheduler('cleanup-stale-drafts', { pattern: CLEANUP_CRON }, { name: 'cleanup-stale-drafts' })` e `queue.upsertJobScheduler('requeue-stuck-processing', { every: STUCK_PROCESSING_CHECK_INTERVAL_MS }, { name: 'requeue-stuck-processing' })` na fila `video-maintenance` (per `phase-03-videos/TD-10` revisions, BullMQ v6 job schedulers)
2. Criar `src/worker/maintenance/stale-draft-cleanup.service.ts` → `run()`: seleciona `draft` com `last_upload_activity_at < now() - STALE_DRAFT_THRESHOLD_DAYS`; para cada um `abortMultipartUpload(storage_key, upload_id)`, `deletePrefix(videos/{id}/)` e `DELETE` da linha, tolerando ausência em cada passo e isolando falhas por vídeo (per `phase-03-videos/TD-10` revisions)
3. Criar `src/worker/maintenance/stuck-processing-requeue.service.ts` → `run()`: seleciona `processing` com `updated_at < now() - STUCK_PROCESSING_THRESHOLD_MINUTES` e chama `VideoProcessingProducer.requeue(id)` para cada um (per `phase-03-videos/TD-10` revision)
4. Criar `src/worker/maintenance/video-maintenance.processor.ts` — `@Processor(VIDEO_MAINTENANCE_QUEUE)` despachando por `job.name` para os dois serviços; registrar scheduler, processor, serviços e `VideoProcessingProducer` em `WorkerModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StaleDraftCleanupService` | Integration (DB + MinIO reais): rascunho antigo com multipart aberto e parte enviada → multipart abortado, objetos e linha removidos; rascunho recente e vídeo `ready` antigo intocados; segunda execução sem erro | `src/worker/maintenance/stale-draft-cleanup.service.integration-spec.ts` |
| `StuckProcessingRequeueService` | Integration (DB + Redis reais): `processing` antigo sem job → job criado; com job em espera → sem duplicar; `processing` recente → ignorado | `src/worker/maintenance/stuck-processing-requeue.service.integration-spec.ts` |
| `MaintenanceScheduler` | Integration (Redis real): após bootstrap, `getJobSchedulers()` contém `cleanup-stale-drafts` com `CLEANUP_CRON` e `requeue-stuck-processing` com o intervalo configurado; bootstrap repetido não duplica | `src/worker/maintenance/maintenance.scheduler.integration-spec.ts` |

**Dependencies:** SI-03.11 — `WorkerModule`; SI-03.4 — `requeue`; SI-03.3 — abort e remoção de objetos

**Acceptance criteria:**

- Um rascunho com `last_upload_activity_at` de 8 dias atrás deixa de existir no banco e em `videos/{id}/` após a execução de `cleanup-stale-drafts`, e seu multipart não aparece em `ListMultipartUploads`
- Um rascunho com atividade de 1 dia atrás permanece após a execução
- Um vídeo `processing` há 20 minutos sem job ganha um job `process-video` com `id = videoId` após `requeue-stuck-processing`
- Reiniciar o worker mantém exatamente um scheduler de cada job em `video-maintenance`

---

### SI-03.20 — Exportar openapi.json e documentar o fluxo de vídeos

**Description:** Atualiza o contrato OpenAPI versionado com os 9 endpoints da fase e documenta o fluxo de upload para quem consome a API.

**Technical actions:**

1. Rodar `docker compose exec nestjs-api npm run openapi:export` e commitar `nestjs-project/openapi.json` com os 9 endpoints de `/videos` (per `openapi-docs-nestjs/TD-02`)
2. Atualizar `nestjs-project/README.md` com o fluxo de upload (start → assinar partes → PUT direto ao storage → listar partes para retomar → complete → acompanhar `status`), a lista de formatos aceitos e a limitação HEVC (per `accepted-upload-formats/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `openapi-export` | Integration: o documento exportado contém as 9 operações de `/videos` com os status de `### API Contracts` | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.7, SI-03.8, SI-03.9, SI-03.10, SI-03.14, SI-03.15, SI-03.16, SI-03.17, SI-03.18 — todas as rotas precisam existir

**Acceptance criteria:**

- `nestjs-project/openapi.json` contém `POST /videos`, `POST`/`GET /videos/{id}/upload/parts`, `POST /videos/{id}/upload/complete`, `GET /videos/{id}`, `/playback-url`, `/download-url`, `/status` e `POST /videos/{id}/reprocess`
- Cada operação de `/videos` documenta suas respostas de erro com o envelope `{ statusCode, error, message }`
- A descrição de `POST /videos` menciona que HEVC não é aceito

---

## Technical Specifications

### Data Model

#### Video

Table `videos` (per phase-03-videos/TD-07, TD-08).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated — internal only, never exposed in routes; storage keys derive from it (phase-03-videos/TD-01, TD-07) |
| public_id | varchar(11) | unique, not null — `randomBytes(8).toString('base64url')`, regenerated on unique violation; used in API routes (phase-03-videos/TD-07) |
| channel_id | uuid | FK → `channels.id` `ON DELETE RESTRICT ON UPDATE NO ACTION`, not null — owning channel (channel ↔ user is 1:1) (phase-03-videos/TD-08) |
| title | varchar(255) | not null — sent optionally at upload start; when omitted, the filename without its last extension (the whole filename when that leaves an empty string) (phase-03-videos/TD-08 revision) |
| status | enum `video_status` (`draft`, `processing`, `ready`, `failed`) | not null, default `draft` — processing lifecycle only; publication/visibility is a separate column added in Phase 04 (phase-03-videos/TD-08 revision) |
| failure_reason | varchar(64) | nullable — see CHECK `chk_videos_failure_reason` (phase-03-videos/TD-08, TD-11, accepted-upload-formats/TD-01 revision) |
| upload_id | varchar(1024) | nullable — S3 multipart upload id; see CHECK `chk_videos_upload_id` (phase-03-videos/TD-08, TD-10) |
| storage_key | varchar(255) | not null — object key of the original, `videos/{id}/original`, set when the row is created (phase-03-videos/TD-01, TD-08 revision) |
| thumbnail_key | varchar(255) | nullable — object key of the thumbnail, `videos/{id}/thumbnail.jpg`, set by the worker when the thumbnail is stored (phase-03-videos/TD-01, TD-08 revision, TD-09) |
| original_filename | varchar(255) | not null — declared at upload start; source of the download file name (phase-03-videos/TD-06) |
| content_type | varchar(64) | not null — declared type, already checked against the allowlist (accepted-upload-formats/TD-01) |
| declared_size | bigint | not null — see CHECK `chk_videos_declared_size` (phase-03-videos/TD-02, TD-10) |
| part_size | integer | not null — bytes per part fixed at upload start from `UPLOAD_PART_SIZE_BYTES`; the last part may be smaller (phase-03-videos/TD-02) |
| part_count | integer | not null — `ceil(declared_size / part_size)`, between 1 and 10000; `complete` requires exactly the parts `1..part_count` (phase-03-videos/TD-02, TD-10) |
| size_bytes | bigint | nullable — actual object size from `HeadObject` at completion; see CHECK `chk_videos_size_bytes` (phase-03-videos/TD-10) |
| duration_seconds | numeric(12,3) | nullable — from `ffprobe` (phase-03-videos/TD-09) |
| width | integer | nullable — from `ffprobe` (phase-03-videos/TD-09) |
| height | integer | nullable — from `ffprobe` (phase-03-videos/TD-09) |
| video_codec | varchar(32) | nullable — from `ffprobe` (phase-03-videos/TD-09, accepted-upload-formats/TD-01) |
| audio_codec | varchar(32) | nullable — `null` when the file has no audio (accepted-upload-formats/TD-01) |
| last_upload_activity_at | timestamptz | not null, default now() — bumped on upload start and on every part-URL signing; read by the stale-draft cleanup (phase-03-videos/TD-10 revision) |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now(), auto-updated |

**Relations:** `Channel` has many `Video` (one-to-many); `Video` many-to-one `Channel` via `channel_id`.

**Foreign key `channel_id` — `ON DELETE RESTRICT`:** a channel that still owns videos cannot be deleted. Cascading the row delete would leave the `videos/{id}/` objects orphaned in storage, so any future channel or account deletion (Phase 04+) must delete each video through the domain (objects first, then row) before deleting the channel. `ON UPDATE NO ACTION`, as in the existing FKs (`channels.user_id`, token tables).

**CHECK constraints (named, created in the migration):**

| Name | Expression | Source |
|------|------------|--------|
| chk_videos_failure_reason | `(status = 'failed' AND failure_reason IN ('UNREADABLE_MEDIA', 'UNSUPPORTED_CODEC', 'NO_VIDEO_STREAM', 'PROCESSING_FAILED')) OR (status <> 'failed' AND failure_reason IS NULL)` — present only with `failed`, and only with a value from Error Catalog → Processing failure reasons | phase-03-videos/TD-08, TD-11 revision, accepted-upload-formats/TD-01 revision |
| chk_videos_ready_metadata | `status <> 'ready' OR (duration_seconds IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL AND video_codec IS NOT NULL AND thumbnail_key IS NOT NULL AND size_bytes IS NOT NULL)` — a `ready` video always has the metadata, the thumbnail and the checked size | phase-03-videos/TD-08 (`processing → ready` once metadata and thumbnail are stored), TD-09 |
| chk_videos_upload_id | `(status = 'draft') = (upload_id IS NOT NULL)` — a draft always has an open upload, and no other state keeps one | phase-03-videos/TD-08, TD-10 revision |
| chk_videos_declared_size | `declared_size > 0 AND declared_size <= 10737418240` (10 GiB) | phase-03-videos/TD-02 |
| chk_videos_parts | `part_size > 0 AND part_count BETWEEN 1 AND 10000` | phase-03-videos/TD-02 |
| chk_videos_size_bytes | `size_bytes IS NULL OR size_bytes = declared_size` | phase-03-videos/TD-10 |
| chk_videos_dimensions | `(width IS NULL OR width > 0) AND (height IS NULL OR height > 0) AND (duration_seconds IS NULL OR duration_seconds >= 0)` | phase-03-videos/TD-09 |

**Indexes:** unique on `public_id`; btree on `channel_id`; btree on (`status`, `last_upload_activity_at`) for the cleanup query.

**Status transitions (single writer each, phase-03-videos/TD-08):** every transition is a conditional `UPDATE ... WHERE id = :id AND status = <expected>`, so a repeated request cannot apply it twice.

| From → To | Writer | Same UPDATE also sets |
|-----------|--------|-----------------------|
| (none) → `draft` | API, upload start (phase-03-videos/TD-02) | `upload_id`, `storage_key`, `part_size`, `part_count`, `title` |
| `draft` → `processing` | API, `complete` (phase-03-videos/TD-10) | `size_bytes`; clears `upload_id` (never cleared before this commit, TD-10 revision) |
| `processing` → `ready` | worker (phase-03-videos/TD-09) | `duration_seconds`, `width`, `height`, `video_codec`, `audio_codec`, `thumbnail_key` |
| `processing` → `failed` | worker, permanent error or last attempt (phase-03-videos/TD-11) | `failure_reason` |
| `failed` → `processing` | API, reprocess, only with `failure_reason = PROCESSING_FAILED` (phase-03-videos/TD-11 revisions) | clears `failure_reason` |

The enqueue happens after the transition commits; recovery of a lost enqueue is described under Events/Messages (phase-03-videos/TD-03, TD-10 revisions).

**Storage objects (phase-03-videos/TD-01):** `videos/{id}/original` and `videos/{id}/thumbnail.jpg` in the single private bucket; their keys are persisted in `storage_key` and `thumbnail_key`.

### API Contracts

All errors use the inherited envelope `{ statusCode, error, message }` (phase-02-auth/TD-07). `:id` is always the video `public_id` (phase-03-videos/TD-07). Authenticated endpoints rely on the global `JwtAuthGuard` (`Authorization: Bearer <access_token>`); anonymous endpoints are marked `@Public()`. Each endpoint carries explicit OpenAPI decorators (`@ApiOperation`, `@ApiResponse` per status, `@ApiParam`, `@ApiBody`) per openapi-docs-nestjs/TD-01 revision. Browser-facing URLs (part uploads, playback, download, thumbnail) are presigned with the public client on `S3_PUBLIC_ENDPOINT`; every other storage call uses the server client on `S3_ENDPOINT` (s3-client-library/TD-01 revision, phase-03-videos/TD-01 revision).

#### POST /videos (SI-03.5)

Starts an upload: checks the declared format, creates the `draft` video owned by the caller's channel and opens the S3 multipart upload (phase-03-videos/TD-02, TD-08).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- filename: string, required — 1–255 characters
- size: integer, required — bytes, `>= 1` and `<= 10737418240` (10 GiB)
- content_type: string, required — non-empty string; the DTO checks only the type, and the allowlist is checked in the domain (see Validation Rules)
- title: string, optional — 1–255 characters after trimming; defaults to the filename without its last extension (phase-03-videos/TD-08 revision)

**Response 201:**
- id: string (public id, 11 chars)
- title: string
- status: `draft`
- part_size: integer (bytes) — size of every part except the last
- part_count: integer — `ceil(size / part_size)`; the client uploads parts `1..part_count`

**Error responses:**
- 415 UNSUPPORTED_FORMAT: `content_type` or the filename extension is outside the allowlist, or they do not match each other (accepted-upload-formats/TD-01)
- 400 validation error: body fails type/shape validation (missing field, wrong type, `size` out of range, `title`/`filename` length)
- 401: missing or invalid access token

---

#### POST /videos/:id/upload/parts (SI-03.6)

Signs presigned `UploadPart` URLs for the requested parts with the public client (phase-03-videos/TD-02, s3-client-library/TD-01). Bumps `last_upload_activity_at`.

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1–100 unique integers `>= 1`; each must also be `<= part_count` (domain check)

**Response 200:**
- parts: `{ part_number: integer, url: string }[]`
- expires_in: integer (seconds) — `UPLOAD_PART_URL_TTL_SECONDS`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is not `draft`
- 400 INVALID_UPLOAD_PARTS: a requested part number is greater than `part_count`
- 400 validation error: `part_numbers` fails type/shape validation
- 401: missing or invalid access token

---

#### GET /videos/:id/upload/parts (SI-03.6)

Lists the parts already stored, so the client can resume. The service calls `ListParts` repeatedly, passing `PartNumberMarker = NextPartNumberMarker` while `IsTruncated` is true, and returns the merged list; the client never sees storage pagination (phase-03-videos/TD-02, s3-client-library/TD-01).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- parts: `{ part_number: integer, etag: string, size: integer }[]` — every stored part, ascending by `part_number` (at most `part_count`)
- part_size: integer
- part_count: integer

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is not `draft`
- 401: missing or invalid access token

---

#### POST /videos/:id/upload/complete (SI-03.7)

Completes the multipart upload, checks the object with `HeadObject`, moves the video to `processing` and enqueues the processing job (phase-03-videos/TD-10, TD-03, TD-08).

**Request headers:**
- Authorization: Bearer <access_token>
- Content-Type: application/json

**Request body:**
- parts: `{ part_number: integer, etag: string }[]`, required — the DTO checks the shape (array of 1–10000 items, integer `part_number`, non-empty string `etag`); the domain requires exactly the parts `1..part_count`, each once, in ascending order

**Behavior:**
1. Video in `processing` → re-enqueue (`jobId = videoId`) and answer 202, as if the transition had just happened (lost-enqueue recovery, phase-03-videos/TD-10 revision).
2. Video in `draft` → check that `parts` is exactly `1..part_count`, otherwise 400 INVALID_UPLOAD_PARTS without calling storage.
3. `CompleteMultipartUpload`. If it returns `NoSuchUpload` and `HeadObject` finds the original, an earlier call already completed the upload: continue to step 4. If `NoSuchUpload` and the original is absent → 400 INVALID_UPLOAD_PARTS (phase-03-videos/TD-10 revision).
4. `HeadObject` on `storage_key`. Size different from `declared_size` → delete the original object and the row at once, then 422 UPLOAD_SIZE_MISMATCH (phase-03-videos/TD-10 revision).
5. Conditional update `draft → processing` setting `size_bytes` and clearing `upload_id`; then enqueue `process-video`.

**Response 202:**
- id: string
- status: `processing`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is `ready` or `failed`
- 400 INVALID_UPLOAD_PARTS: `parts` is not exactly `1..part_count`, or storage rejects the list (`InvalidPart`, `InvalidPartOrder`, or `NoSuchUpload` with no stored original)
- 422 UPLOAD_SIZE_MISMATCH: stored object differs from `declared_size`; the object and the video row have been deleted
- 400 validation error: `parts` fails type/shape validation
- 401: missing or invalid access token

---

#### GET /videos/:id (SI-03.11)

Public metadata of a playable video (`@Public()`, phase-03-videos/TD-06). Per the TD-06 revision resolving AMB-2, a video whose `status != ready` answers 404 VIDEO_NOT_FOUND to every caller, including its owner, who follows progress through `GET /videos/:id/status`.

**Response 200:**
- id: string
- title: string
- status: `ready`
- duration_seconds: number
- width: integer
- height: integer
- thumbnail_url: string — presigned GET of `thumbnail_key`, public client, `MEDIA_URL_TTL_SECONDS` (phase-03-videos/TD-01, TD-06)
- created_at: string (ISO-8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, malformed id, or `status != ready` (phase-03-videos/TD-06 revision, AMB-2)

---

#### GET /videos/:id/playback-url (SI-03.11)

Presigned GET of the original, played by the browser over HTTP Range (`@Public()`, phase-03-videos/TD-05 C, TD-06). Per the TD-06 revision resolving AMB-2, a video whose `status != ready` answers 404 VIDEO_NOT_FOUND to every caller, including its owner.

**Response 200:**
- url: string — presigned GET of `storage_key`, public client
- expires_in: integer (seconds) — `MEDIA_URL_TTL_SECONDS`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, malformed id, or `status != ready` (phase-03-videos/TD-06 revision, AMB-2)

---

#### GET /videos/:id/download-url (SI-03.11)

Same presigned GET with `ResponseContentDisposition` (`@Public()`, phase-03-videos/TD-06). Per the TD-06 revision resolving AMB-2, a video whose `status != ready` answers 404 VIDEO_NOT_FOUND to every caller, including its owner.

**Content-Disposition built from `original_filename`:**
- Sanitize: drop any path prefix (up to the last `/` or `\`), remove control characters (U+0000–U+001F, U+007F) and `"`, trim spaces and dots at both ends; if nothing is left, use `video` plus the extension of `content_type` (`.mp4`, `.mov`, `.webm`).
- ASCII fallback: the sanitized name with every non-ASCII character replaced by `_`.
- Value: `attachment; filename="<ascii fallback>"; filename*=UTF-8''<sanitized name percent-encoded per RFC 5987>` (`encodeURIComponent`, plus `'`, `(`, `)`, `*` escaped).

**Response 200:**
- url: string — presigned GET of `storage_key`, public client, carrying `response-content-disposition`
- expires_in: integer (seconds) — `MEDIA_URL_TTL_SECONDS`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, malformed id, or `status != ready` (phase-03-videos/TD-06 revision, AMB-2)

---

#### GET /videos/:id/status (SI-03.12)

Owner view of the processing lifecycle, for any status (phase-03-videos/TD-08, TD-06 revision).

**Request headers:**
- Authorization: Bearer <access_token>

**Response 200:**
- id: string
- title: string
- status: `draft` | `processing` | `ready` | `failed`
- failure_reason: `UNREADABLE_MEDIA` | `UNSUPPORTED_CODEC` | `NO_VIDEO_STREAM` | `PROCESSING_FAILED` | null
- updated_at: string (ISO-8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 401: missing or invalid access token

---

#### POST /videos/:id/reprocess (SI-03.12)

Owner-requested reprocessing (phase-03-videos/TD-11 revisions):
- `failed` with `failure_reason = PROCESSING_FAILED` → remove the failed `process-video` job with `jobId = videoId`, conditional update `failed → processing` clearing `failure_reason`, then enqueue.
- `processing` → re-enqueue only (`jobId = videoId`, idempotent), recovering a lost enqueue (phase-03-videos/TD-10 revision).
- Any other state, or `failed` with a permanent reason → refused.

**Request headers:**
- Authorization: Bearer <access_token>

**Response 202:**
- id: string
- status: `processing`

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown id, or the caller does not own the video
- 409 INVALID_VIDEO_STATUS: video is `draft` or `ready`, or `failed` with `UNREADABLE_MEDIA`, `UNSUPPORTED_CODEC` or `NO_VIDEO_STREAM`
- 401: missing or invalid access token

---

#### Validation Rules — videos

Two layers, so the same rule never produces two different errors:

- **DTO (`ValidationPipe` → 400 validation error)** — type and shape only:
  - `filename`: required string, 1–255 characters
  - `size`: required integer, 1 to 10737418240
  - `content_type`: required non-empty string (no allowlist check here)
  - `title`: optional string, 1–255 characters after trimming
  - `part_numbers`: required array, 1–100 unique integers, each `>= 1`
  - `parts`: required array, 1–10000 items; `part_number` integer `>= 1`; `etag` non-empty string
- **Domain (`DomainException`)**:
  - Format allowlist → 415 UNSUPPORTED_FORMAT (accepted-upload-formats/TD-01 revision): `content_type` (lowercased) in {`video/mp4`, `video/quicktime`, `video/webm`}; the filename extension (case-insensitive) in {`.mp4`, `.m4v`, `.mov`, `.webm`}; and they match: `.mp4`/`.m4v` ↔ `video/mp4`, `.mov` ↔ `video/quicktime`, `.webm` ↔ `video/webm`
  - `part_numbers` each `<= part_count` → 400 INVALID_UPLOAD_PARTS
  - `parts` exactly `1..part_count`, each once, ascending → 400 INVALID_UPLOAD_PARTS
- **`:id`**: an 11-character base64url string; anything else is answered as 404 VIDEO_NOT_FOUND (no 400), so route ids are never validated by the DTO layer

### Authorization Matrix

Owner = authenticated user whose channel is the video's `channel_id`. A non-owner gets 404 VIDEO_NOT_FOUND on owner-only endpoints, so drafts and failures are not revealed (phase-03-videos/TD-02, TD-11). On the three public endpoints, per the TD-06 revision resolving AMB-2, every `ready` video is readable anonymously by its public id, and any video whose `status != ready` answers 404 VIDEO_NOT_FOUND to every caller, including its owner; the owner follows progress through `GET /videos/:id/status`. Because `@Public()` skips token parsing in `JwtAuthGuard`, the public endpoints never look at the caller.

| Endpoint | Anonymous | Authenticated | Owner |
|----------|-----------|---------------|-------|
| POST /videos | ✗ | ✓ | — (creates the owned video) |
| POST /videos/:id/upload/parts | ✗ | ✗ | ✓ (`draft` only) |
| GET /videos/:id/upload/parts | ✗ | ✗ | ✓ (`draft` only) |
| POST /videos/:id/upload/complete | ✗ | ✗ | ✓ (`draft`, or `processing` for re-enqueue) |
| GET /videos/:id | ✓ (`ready` only) | ✓ (`ready` only) | ✓ (`ready` only) |
| GET /videos/:id/playback-url | ✓ (`ready` only) | ✓ (`ready` only) | ✓ (`ready` only) |
| GET /videos/:id/download-url | ✓ (`ready` only) | ✓ (`ready` only) | ✓ (`ready` only) |
| GET /videos/:id/status | ✗ | ✗ | ✓ (any status) |
| POST /videos/:id/reprocess | ✗ | ✗ | ✓ (`failed` + `PROCESSING_FAILED`, or `processing`) |

### Error Catalog

New domain exceptions extend `DomainException` and are rendered by the existing `DomainExceptionFilter` as `{ statusCode, error, message }` (phase-02-auth/TD-07). Non-ready videos on public endpoints use VIDEO_NOT_FOUND (phase-03-videos/TD-06 revision, AMB-2); there is no separate "not ready" code.

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | Unknown or malformed `public_id`; caller is not the owner on an owner-only endpoint; public endpoint on a video whose `status != ready` (phase-03-videos/TD-06 revision) |
| INVALID_VIDEO_STATUS | 409 | Upload-parts operation on a video that is not `draft`; `complete` on a `ready` or `failed` video; reprocess on a `draft` or `ready` video, or on a `failed` video with a permanent `failure_reason` (phase-03-videos/TD-11 revisions) |
| UNSUPPORTED_FORMAT | 415 | Declared `content_type` or filename extension outside the allowlist, or the two do not match, at upload start (accepted-upload-formats/TD-01) |
| INVALID_UPLOAD_PARTS | 400 | Part number above `part_count` when signing; `complete` with a list other than exactly `1..part_count`; storage rejects the list (`InvalidPart`, `InvalidPartOrder`, `NoSuchUpload` with no stored original) |
| UPLOAD_SIZE_MISMATCH | 422 | `HeadObject` size after completion differs from `declared_size`; the object and the row are deleted before answering (phase-03-videos/TD-10 revision) |

#### Processing failure reasons (`videos.failure_reason`, not HTTP)

Allowed values are enforced by CHECK `chk_videos_failure_reason` (Data Model).

| failure_reason | Kind (phase-03-videos/TD-11) | Trigger | Reprocess |
|----------------|------------------------------|---------|-----------|
| UNREADABLE_MEDIA | permanent | `ffprobe` cannot parse the file (phase-03-videos/TD-09) | refused |
| UNSUPPORTED_CODEC | permanent | Container, video codec or audio codec outside the allowlist: MP4/MOV/WebM; H.264, VP8, VP9, AV1; AAC, MP3, Opus, Vorbis or no audio; HEVC is rejected (accepted-upload-formats/TD-01 revision) | refused |
| NO_VIDEO_STREAM | permanent | `ffprobe` finds no video stream | refused |
| PROCESSING_FAILED | transient, retries exhausted | Storage, database or FFmpeg error still failing after the last attempt | allowed |

### Events/Messages

Queues run on BullMQ + Redis through `@nestjs/bullmq` (phase-03-videos/TD-03). Producers live in the API; consumers and job schedulers live only in the worker process (phase-03-videos/TD-04).

#### Job `process-video` (queue `video-processing`)

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoProcessingProducer` in the API, called by `complete` and `reprocess` (per phase-03-videos/TD-10, TD-11), and by the `requeue-stuck-processing` job in the worker (per phase-03-videos/TD-10 revision)
**Consumer:** `VideoProcessor` (`@Processor('video-processing', { concurrency: VIDEO_WORKER_CONCURRENCY })`, `WorkerHost`) in the worker (per phase-03-videos/TD-04, TD-09)
**Trigger:** after the conditional update `draft → processing` (completion) or `failed → processing` (reprocess) commits, and whenever `complete`/`reprocess` find the video already in `processing` (lost-enqueue recovery, phase-03-videos/TD-10 revision).
**Delivery semantics:** at-least-once (per phase-03-videos/TD-03).

- **Idempotent enqueue (phase-03-videos/TD-03 revision):** `jobId = videoId`. BullMQ ignores an `add` whose `jobId` already exists, so a repeated `complete` cannot enqueue twice. Completed jobs are removed (`removeOnComplete: true`). Failed jobs are kept with a bounded count (`removeOnFail: { count: 1000 }`), and reprocess removes the failed job with that `jobId` before adding it again, otherwise the new `add` would be a no-op.
- **Retries (phase-03-videos/TD-11):** `attempts: VIDEO_PROCESSING_ATTEMPTS`, `backoff: { type: 'exponential', delay: VIDEO_PROCESSING_BACKOFF_MS }`. Permanent errors throw `UnrecoverableError` and fail the job at once.
- **Processing steps (phase-03-videos/TD-09 revisions, TD-05 C):** re-read the video and return without work unless `status = processing`; presign an internal GET of `storage_key` with the server client (`S3_ENDPOINT`, `WORKER_MEDIA_URL_TTL_SECONDS`); run `ffprobe` on that URL (HTTP Range, the original is never downloaded to the worker disk); check the allowlist (accepted-upload-formats/TD-01); extract one frame with `ffmpeg` from the same URL into a temporary JPEG; upload it to `videos/{id}/thumbnail.jpg`; conditional update `processing → ready` with the metadata and `thumbnail_key`. A rerun overwrites the thumbnail and the metadata.
- **Failure mapping:** `ffprobe` cannot parse → `UNREADABLE_MEDIA`; no video stream → `NO_VIDEO_STREAM`; container/codec outside the allowlist → `UNSUPPORTED_CODEC` (all `UnrecoverableError`); any other error is transient and, at the last attempt, becomes `PROCESSING_FAILED`. `process()` catches the error and, when it is permanent or `job.attemptsMade + 1 >= job.opts.attempts`, writes `processing → failed` with the `failure_reason` before rethrowing; earlier transient attempts rethrow without touching the row, so BullMQ retries them.

#### Job `cleanup-stale-drafts` (queue `video-maintenance`)

**Payload:**

```json
{}
```

**Producer:** job scheduler `cleanup-stale-drafts` upserted at worker bootstrap with `queue.upsertJobScheduler(id, { pattern: CLEANUP_CRON }, { name: 'cleanup-stale-drafts' })` (per phase-03-videos/TD-10 revisions)
**Consumer:** `VideoMaintenanceProcessor` in the worker (per phase-03-videos/TD-04)
**Trigger:** on the `CLEANUP_CRON` schedule (daily by default). Selects `draft` videos whose `last_upload_activity_at` is older than `STALE_DRAFT_THRESHOLD_DAYS` (7 by default). For each one it calls `AbortMultipartUpload` with the stored `upload_id`, deletes the `videos/{id}/` objects, then deletes the row.
**Delivery semantics:** at-least-once; every step tolerates "already gone" (`NoSuchUpload`, missing object, missing row), so a rerun is safe. On AWS S3 the `AbortIncompleteMultipartUpload` lifecycle rule is an optional safety net; MinIO rejects that rule, so the job is the primary mechanism on both (phase-03-videos/TD-10 revision).

#### Job `requeue-stuck-processing` (queue `video-maintenance`)

**Payload:**

```json
{}
```

**Producer:** job scheduler `requeue-stuck-processing` upserted at worker bootstrap with `{ every: STUCK_PROCESSING_CHECK_INTERVAL_MS }` (per phase-03-videos/TD-10 revision)
**Consumer:** `VideoMaintenanceProcessor` in the worker (per phase-03-videos/TD-04)
**Trigger:** selects `processing` videos whose `updated_at` is older than `STUCK_PROCESSING_THRESHOLD_MINUTES`. For each one it looks up the `process-video` job with `jobId = videoId`: no job → enqueue; job in the failed set → remove it, then enqueue; job waiting, delayed or active → leave it.
**Delivery semantics:** at-least-once; enqueueing is idempotent by `jobId`, so overlapping runs are safe. Separate queue from `video-processing`, so maintenance never waits behind video processing.

### Configuration & Infrastructure

#### Environment variables

Every variable read by the API or the worker is added to the Joi schema in `src/config/env.validation.ts` and to `.env.example` (inherited convention, phase-01-configuracao-base/TD-02). Hosts are Compose service names, never `localhost`, except `S3_PUBLIC_ENDPOINT`, which is the browser-reachable address (phase-03-videos/TD-01). Variables read only by Compose services (MinIO) go to `.env.example` but not to Joi.

| Variable | Joi | `.env.example` | Read by | Source |
|----------|-----|----------------|---------|--------|
| S3_ENDPOINT | `Joi.string().uri().required()` | `http://minio:9000` | server S3 client (API + worker) | phase-03-videos/TD-01 |
| S3_PUBLIC_ENDPOINT | `Joi.string().uri().required()` | `http://localhost:9000` | public S3 client (presign of browser URLs only) | phase-03-videos/TD-01, s3-client-library/TD-01 revision |
| S3_REGION | `Joi.string().default('us-east-1')` | `us-east-1` | both S3 clients | s3-client-library/TD-01 |
| S3_ACCESS_KEY_ID | `Joi.string().required()` | `streamtube` | both S3 clients | s3-client-library/TD-01 |
| S3_SECRET_ACCESS_KEY | `Joi.string().required()` | `streamtube-secret` | both S3 clients | s3-client-library/TD-01 |
| S3_BUCKET | `Joi.string().required()` | `streamtube-videos` | storage service, bucket bootstrap | phase-03-videos/TD-01 |
| S3_MANAGE_BUCKET_RULES | `Joi.boolean().default(false)` | `false` | bucket bootstrap — `true` only on AWS S3 (applies CORS + lifecycle) | phase-03-videos/TD-01, TD-10 revisions |
| CORS_ALLOWED_ORIGIN | `Joi.string().uri().default('http://localhost:3001')` | `http://localhost:3001` | bucket CORS rule when `S3_MANAGE_BUCKET_RULES=true` | phase-03-videos/TD-01 |
| REDIS_HOST | `Joi.string().default('redis')` | `redis` | `BullModule.forRootAsync` (API + worker) | phase-03-videos/TD-03 |
| REDIS_PORT | `Joi.number().port().default(6379)` | `6379` | `BullModule.forRootAsync` | phase-03-videos/TD-03 |
| UPLOAD_PART_SIZE_BYTES | `Joi.number().integer().min(5242880).default(16777216)` | `16777216` | upload start (16 MiB → 640 parts for 10 GiB, under the 10000-part limit) | phase-03-videos/TD-02 |
| UPLOAD_PART_URL_TTL_SECONDS | `Joi.number().integer().min(60).default(3600)` | `3600` | part-URL signing | phase-03-videos/TD-02 |
| MEDIA_URL_TTL_SECONDS | `Joi.number().integer().min(60).default(900)` | `900` | playback, download and thumbnail URLs | phase-03-videos/TD-06 |
| WORKER_MEDIA_URL_TTL_SECONDS | `Joi.number().integer().min(60).default(3600)` | `3600` | internal URL read by `ffprobe`/`ffmpeg` | phase-03-videos/TD-09 revision |
| VIDEO_PROCESSING_ATTEMPTS | `Joi.number().integer().min(1).default(3)` | `3` | `process-video` job options | phase-03-videos/TD-11 |
| VIDEO_PROCESSING_BACKOFF_MS | `Joi.number().integer().min(0).default(30000)` | `30000` | `process-video` exponential backoff | phase-03-videos/TD-11 |
| VIDEO_WORKER_CONCURRENCY | `Joi.number().integer().min(1).default(1)` | `1` | `VideoProcessor` concurrency | phase-03-videos/TD-03, TD-04 |
| STALE_DRAFT_THRESHOLD_DAYS | `Joi.number().integer().min(1).default(7)` | `7` | `cleanup-stale-drafts` | phase-03-videos/TD-10 revision |
| CLEANUP_CRON | `Joi.string().default('0 0 3 * * *')` | `0 0 3 * * *` | `cleanup-stale-drafts` scheduler | phase-03-videos/TD-10 revision |
| STUCK_PROCESSING_THRESHOLD_MINUTES | `Joi.number().integer().min(1).default(15)` | `15` | `requeue-stuck-processing` | phase-03-videos/TD-10 revision |
| STUCK_PROCESSING_CHECK_INTERVAL_MS | `Joi.number().integer().min(10000).default(300000)` | `300000` | `requeue-stuck-processing` scheduler | phase-03-videos/TD-10 revision |
| MINIO_ROOT_USER | — (Compose only) | `streamtube` (same value as `S3_ACCESS_KEY_ID`) | `minio` service | phase-03-videos/TD-01 |
| MINIO_ROOT_PASSWORD | — (Compose only) | `streamtube-secret` (same value as `S3_SECRET_ACCESS_KEY`) | `minio` service | phase-03-videos/TD-01 |
| MINIO_API_CORS_ALLOW_ORIGIN | — (Compose only) | `http://localhost:3001` | `minio` service — global CORS for browser part uploads and playback | phase-03-videos/TD-01 revision |

Config namespaces follow the inherited `registerAs` convention (phase-01-configuracao-base/TD-03): `src/config/storage.config.ts` (`S3_*`, `CORS_ALLOWED_ORIGIN`), `src/config/queue.config.ts` (`REDIS_*`), `src/config/video.config.ts` (upload, TTL, retry, concurrency and maintenance values).

#### Docker Compose (`nestjs-project/compose.yaml`)

- **`minio`** — image `pgsty/minio:RELEASE.2026-08-04T00-00-00Z@sha256:b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372` (phase-03-videos/TD-01 revision); `command: server /data --console-address ":9001"`; ports `9000:9000` (S3 API, reached by the browser through `S3_PUBLIC_ENDPOINT`) and `9001:9001` (console); named volume `minio-data:/data`; environment `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `MINIO_API_CORS_ALLOW_ORIGIN`; healthcheck on `/minio/health/live`.
- **`redis`** — official Redis image pinned to an explicit tag; port `6379` not published; named volume `redis-data:/data`; healthcheck `redis-cli ping` (phase-03-videos/TD-03).
- **`video-worker`** — built from `Dockerfile.worker` (same Node base as `Dockerfile.dev` plus `ffmpeg` from Debian apt, phase-03-videos/TD-09); runs `src/main.worker.ts` (`NestFactory.createApplicationContext(WorkerModule)`, no HTTP server, phase-03-videos/TD-04); mounts the project like `nestjs-api`; `depends_on` `db` (healthy), `minio` (healthy), `redis` (healthy); starts with `docker compose up -d`.
- **`nestjs-api`** — gains `depends_on` `minio` (healthy) and `redis` (healthy).

#### Bucket bootstrap

`StorageBootstrapService` (API only, `onApplicationBootstrap`), using the server client:
1. `HeadBucket` on `S3_BUCKET`; on `NotFound`, `CreateBucket` (tolerating `BucketAlreadyOwnedByYou`), so the step is idempotent and safe on every restart.
2. Only when `S3_MANAGE_BUCKET_RULES=true` (AWS S3): `PutBucketCors` allowing `CORS_ALLOWED_ORIGIN` with methods `GET`, `PUT`, `HEAD` and `ExposeHeaders: ['ETag']`, and `PutBucketLifecycleConfiguration` with `AbortIncompleteMultipartUpload` (7 days) as a safety net. Locally both are skipped: MinIO rejects `PutBucketCors` (`NotImplemented`) and that lifecycle rule (`InvalidArgument`); browser CORS comes from `MINIO_API_CORS_ALLOW_ORIGIN`, whose default already answers preflight and exposes `ETag` (phase-03-videos/TD-01, TD-10 revisions).

The bucket stays private: no bucket policy and no public-read ACL (phase-03-videos/TD-01, TD-06).

#### S3 clients

`StorageModule` provides two `S3Client` instances, built from `storage.config.ts` with the same options except the endpoint (s3-client-library/TD-01 and its revision):

```typescript
{
  endpoint,                                  // S3_ENDPOINT (server) | S3_PUBLIC_ENDPOINT (public)
  region: S3_REGION,
  credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
}
```

- **Server client (`S3_ENDPOINT`)** — every storage call (`CreateMultipartUpload`, `ListParts`, `CompleteMultipartUpload`, `AbortMultipartUpload`, `HeadObject`, `PutObject`, `DeleteObject(s)`, bucket bootstrap) and the internal presigned GET read by the worker.
- **Public client (`S3_PUBLIC_ENDPOINT`)** — used only with `getSignedUrl` for URLs handed to browsers: `UploadPart`, playback `GetObject`, download `GetObject` with `ResponseContentDisposition`, thumbnail `GetObject`.

`WHEN_REQUIRED` keeps checksum headers out of presigned `UploadPart` URLs, which is what lets the browser upload parts. An integration test against the pinned MinIO image covers a presigned `UploadPart` and a presigned `GET` (s3-client-library/TD-01).

#### OpenAPI

The new endpoints are documented with explicit decorators (openapi-docs-nestjs/TD-01 revision), and the committed `nestjs-project/openapi.json` is regenerated with `npm run openapi:export` (openapi-docs-nestjs/TD-02). The HEVC limitation is stated in the `POST /videos` operation description (accepted-upload-formats/TD-01).

---

## Dependency Map

```
SI-03.1 (root)
└── SI-03.2 — depends on SI-03.1 (variáveis MINIO_* no .env.example)
    ├── SI-03.3 — depends on SI-03.1, SI-03.2 (config S3 + MinIO rodando)
    └── SI-03.4 — depends on SI-03.1, SI-03.2 (config da fila + Redis rodando)
SI-03.5 (root, independent — entidade + migration)
SI-03.6 (root, independent — regras de domínio puras)

SI-03.7 — depends on SI-03.3, SI-03.4, SI-03.5, SI-03.6 (POST /videos usa storage, módulo de fila, entidade e regras)
└── SI-03.8 — depends on SI-03.7 (vídeo draft + VideosController)
    ├── SI-03.9 — depends on SI-03.8 (VideoAccessService + partes enviadas)
    │   └── SI-03.10 — depends on SI-03.9, SI-03.4 (fluxo de partes + producer)
    │       └── SI-03.13 — depends on SI-03.10, SI-03.12 (vídeos em processing + mídia)
    │           └── SI-03.14 — depends on SI-03.13, SI-03.7 (vídeos ready com thumbnail)
    │               └── SI-03.15 — depends on SI-03.14 (findReadyOrFail)
    │                   └── SI-03.16 — depends on SI-03.15, SI-03.6 (URL de mídia + Content-Disposition)
    └── SI-03.17 — depends on SI-03.8 (VideoAccessService)
        └── SI-03.18 — depends on SI-03.17, SI-03.4 (VideoLifecycleService + requeue)

SI-03.11 — depends on SI-03.3, SI-03.4, SI-03.5 (WorkerModule importa storage, fila e entidade)
├── SI-03.12 — depends on SI-03.11, SI-03.3 (imagem com FFmpeg + URL interna)
│   └── SI-03.13 — (see above)
└── SI-03.19 — depends on SI-03.11, SI-03.4, SI-03.3 (WorkerModule + requeue + abort/remoção)

SI-03.20 — depends on SI-03.7, SI-03.8, SI-03.9, SI-03.10, SI-03.14, SI-03.15, SI-03.16, SI-03.17, SI-03.18 (todas as rotas)
```

---

## Deliverables

- [ ] SI-03.1 — Infra: dependências, variáveis de ambiente e namespaces de configuração
- [ ] SI-03.2 — Infra: serviços MinIO e Redis no Docker Compose
- [ ] SI-03.3 — StorageModule: clients S3, StorageService e bootstrap do bucket
- [ ] SI-03.4 — QueueModule e VideoProcessingProducer
- [ ] SI-03.5 — Entidade Video e migration com constraints
- [ ] SI-03.6 — Regras de domínio puras: formatos, título, Content-Disposition, public id e exceções
- [ ] SI-03.7 — Endpoint POST /videos (início do upload)
- [ ] SI-03.8 — Endpoint POST /videos/:id/upload/parts (assinatura de partes)
- [ ] SI-03.9 — Endpoint GET /videos/:id/upload/parts (retomada do upload)
- [ ] SI-03.10 — Endpoint POST /videos/:id/upload/complete (conclusão e enfileiramento)
- [ ] SI-03.11 — Entrypoint do worker e serviço video-worker
- [ ] SI-03.12 — Wrapper tipado de ffprobe/ffmpeg e classificação de mídia
- [ ] SI-03.13 — VideoProcessor: metadados, thumbnail e política de falha
- [ ] SI-03.14 — Endpoint GET /videos/:id (metadados públicos)
- [ ] SI-03.15 — Endpoint GET /videos/:id/playback-url (streaming)
- [ ] SI-03.16 — Endpoint GET /videos/:id/download-url (download)
- [ ] SI-03.17 — Endpoint GET /videos/:id/status (acompanhamento pelo dono)
- [ ] SI-03.18 — Endpoint POST /videos/:id/reprocess
- [ ] SI-03.19 — Jobs de manutenção: limpeza de rascunhos e reenfileiramento
- [ ] SI-03.20 — Exportar openapi.json e documentar o fluxo de vídeos

**Full test suites:**

- [ ] Unit + integration tests pass, including the FFmpeg specs (`cd nestjs-project && docker compose exec video-worker npm test -- --runInBand`) — `video-worker` is the only container with FFmpeg
- [ ] E2E tests pass (`cd nestjs-project && docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`cd nestjs-project && docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`cd nestjs-project && docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully, including `dist/main.worker.js` (`cd nestjs-project && docker compose exec nestjs-api npm run build`)
