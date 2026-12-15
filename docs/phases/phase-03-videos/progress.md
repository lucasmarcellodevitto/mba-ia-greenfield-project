# phase-03-videos — Progress

**Status:** completed
**SIs:** 20/20 completed

### SI-03.1 — Infra: dependências, variáveis de ambiente e namespaces de configuração
- **Status:** completed
- **Tests:** 18 passing
- **Observations:**
  - O `.env` local (não versionado) também recebeu o bloco de variáveis da fase, para o bootstrap e os testes não falharem com as novas variáveis obrigatórias de S3.
  - `requiredEnv` do `env.validation.integration-spec.ts` passou a incluir as variáveis S3 obrigatórias; sem isso os testes de `SWAGGER_ENABLED` quebrariam.

### SI-03.2 — Infra: serviços MinIO e Redis no Docker Compose
- **Status:** completed
- **Tests:** no tests (verificação manual dos ACs: minio/redis healthy, `PONG`, health/live 200, objeto persiste após down/up)
- **Observations:**
  - Redis fixado em `redis:8.2-alpine` (o plano pede só "tag explícita").
  - Healthcheck do MinIO usa o `curl` que existe dentro da imagem `pgsty/minio` fixada (verificado); as variáveis `MINIO_*` são interpoladas pelo Compose a partir do `.env`.

### SI-03.3 — StorageModule: clients S3, StorageService e bootstrap do bucket
- **Status:** completed
- **Tests:** 14 passing
- **Observations:**
  - Criado o helper de teste `src/test/storage.ts` (`requestPresignedUrl`): dentro do container, `S3_PUBLIC_ENDPOINT` (`localhost:9000`) aponta para o próprio container, então o helper abre a conexão em `S3_ENDPOINT` e mantém o header `Host` assinado. Os E2E de playback/download/upload vão reutilizá-lo.
  - O helper envia `Content-Length` explícito, como o navegador; um PUT chunked recebe `411` do MinIO (1 tentativa de fix consumida).
  - `createMultipartUpload` aceita `contentType` opcional, além da `key` pedida no plano.
  - Novo `src/storage/storage.errors.ts` (`isS3Error`) para identificar erros do SDK por `name` (`NotFound`, `NoSuchUpload`, `BucketAlreadyOwnedByYou`).

### SI-03.4 — QueueModule e VideoProcessingProducer
- **Status:** completed
- **Tests:** 6 passing
- **Observations:**
  - **Tooling:** `@nestjs/bullmq@12` e `@nestjs/bull-shared@12` são publicados como ESM puro (`"type": "module"`). Em runtime o Node 25 carrega via `require(esm)` sem problema, mas o ts-jest (CommonJS) não. `package.json` (jest) e `test/jest-e2e.json` ganharam `transformIgnorePatterns` + transform `ts-jest` com `allowJs`/`module: commonjs` só para esses dois pacotes.
  - **Dependência fora do plano:** `bullmq@6` tornou o `ioredis` peer opcional; sem ele, conectar por `connection: { host, port }` falha ("could not load the optional 'ioredis' package"). Instalado `ioredis@^5.11.1`. Vale registrar como revisão da TD-03 / library-refs.
  - No BullMQ 6, `queue.close()` antes da conexão ficar pronta lança `Cannot read properties of undefined (reading 'off')`; o teste do módulo espera `waitUntilReady()` antes de fechar. Na API real o fechamento só ocorre no shutdown.
  - O producer ainda não está registrado em nenhum módulo da aplicação; entra no `VideosModule` do SI-03.7.
  - 3 tentativas de fix consumidas (ESM no Jest, `ioredis`, asserção de `waitUntilReady`). Suítes do SI-03.1 e SI-03.3 rodadas de novo após a mudança no Jest: 35 passing.

### SI-03.5 — Entidade Video e migration com constraints
- **Status:** completed
- **Tests:** 21 passing (video.entity) + 2 passing (migrations, atualizado); suíte completa 199 unit/integration + 52 E2E passando
- **Observations:**
  - **Desvio do plano:** a expressão de `chk_videos_failure_reason` em `### Data Model` tem um buraco de NULL — com `status = 'failed'` e `failure_reason IS NULL`, `IN (...)` dá NULL e o Postgres aceita CHECK NULL, contradizendo o AC #3. Adicionado `failure_reason IS NOT NULL` ao primeiro ramo (entidade e migration). Sugere-se corrigir a expressão no plano.
  - CHECKs declarados com `@Check(name, expr)` na entidade, para que `migration:generate` e o `synchronize` dos testes produzam as mesmas constraints; migration gerada via CLI (`1796746718280-CreateVideos.ts`).
  - Relação só no lado `@ManyToOne` (sem `@OneToMany` em `Channel`), como no Technical action #2; o inverso obrigaria a incluir `Video` em todos os arrays de entidades dos testes que usam `Channel`. Contraria a regra "both sides" de `nestjs-entities.md` — registrar como decisão ou tarefa futura.
  - Transformer compartilhado `src/common/transformers/numeric.transformer.ts` para `bigint`/`numeric` → `number`.
  - `cleanAllTables` agora apaga `videos` primeiro (protegido por `to_regclass`, pois suítes sem `Video` não criam a tabela).
  - `migrations.integration-spec.ts` atualizado: inclui a 3ª migration, drops sequenciais (paralelo dava deadlock com a nova FK) e drop dos tipos enum remanescentes (`CREATE TYPE` falhava).
  - Lint: tipado o helper `validate` de `env.validation.integration-spec.ts` (erros `no-unsafe-*` em linhas do SI-03.1). `npm run lint` ainda acusa erros pré-existentes das Fases 01/02 (auth, channels, mail, users, filters, `create-test-data-source.ts`, `test/auth.e2e-spec.ts`) — fora de escopo, sugerir task separada.
  - Banco de dev recriado com `migration:run` (havia sido apagado no SI-03.2); `migration:revert` remove `videos` e `video_status` e `migration:run` recria os 7 CHECKs.

### SI-03.6 — Regras de domínio puras: formatos, título, Content-Disposition, public id e exceções
- **Status:** completed
- **Tests:** 37 passing (unit)
- **Observations:**
  - Exceções em um único arquivo `src/videos/exceptions/video.exceptions.ts` (o plano diz "`src/videos/exceptions/`" sem nomear o arquivo), no mesmo padrão de `common/exceptions/domain.exception.ts`.
  - `resolveTitle` trata título só com espaços como ausente (a DTO já exige 1–255 após trim; é só defesa).
  - Pela regra de sanitização (aparar pontos nas pontas), um `original_filename` `.mp4` vira `mp4` no download — comportamento literal da spec, sem impacto nos cenários.

### SI-03.7 — Endpoint POST /videos (início do upload)
- **Status:** completed
- **Tests:** 10 unit + 1 integration (VideoUploadService) + 2 integration (findByUserId) + 5 E2E; suíte completa 248 unit/integration + 57 E2E passando
- **Observations:**
  - **`test:e2e` sem `--runInBand`:** o script não tinha a flag, embora `nestjs-project/CLAUDE.md` diga "already configured". Com a primeira suíte E2E de vídeos, as suítes passaram a disputar o banco (500 por FK/NOT NULL). Adicionado `--runInBand` ao script, pois o Deliverable exige `npm run test:e2e` verde.
  - DTO sem `@ApiProperty` manual (o Technical action #2 pede), seguindo `nestjs-dtos.md`: o plugin do Swagger com `classValidatorShim` + `introspectComments` gera o schema a partir dos validadores e do JSDoc.
  - Helper E2E compartilhado `test/support/e2e-app.ts` (`createE2eApp` com pipe e filtros de `main.ts`, `reset()` que limpa tabelas e o throttler, `registerAndLogin` confirmando o e-mail direto no banco), para reuso nos demais E2E de vídeos.
  - `src/videos/videos.constants.ts` com `MAX_UPLOAD_SIZE_BYTES`, `PUBLIC_ID_MAX_ATTEMPTS` e `originalKeyOf()`.
  - `content_type` é persistido em minúsculas (a allowlist já compara em minúsculas).
  - Usuário sem canal lança `Error` genérico (500): todo usuário ganha canal no registro, então é invariante violada; o plano não define erro para isso.
  - `VideosModule` importa `StorageModule.forApi()` (o mesmo de `AppModule`; o Nest deduplica o módulo dinâmico, então o bootstrap do bucket roda uma vez).
  - Sem teste de compilação dedicado de `VideosModule` (fora da tabela de Tests do SI); a fiação é exercida pelo E2E com `AppModule`.
  - Os E2E e a integração deixam multipart uploads abertos no MinIO (a regra de lifecycle os aborta em 7 dias); a integração aborta o seu.

### SI-03.8 — Endpoint POST /videos/:id/upload/parts (assinatura de partes)
- **Status:** completed
- **Tests:** 4 unit (VideoAccessService) + 3 unit + 1 integration (signParts) + 5 E2E; suíte completa 256 unit/integration + 62 E2E passando
- **Observations:**
  - `findOwnedOrFail` resolve dono com uma consulta só (`relations: { channel: true }`, comparando `channel.user_id`), sem passar pelo `ChannelsService`.
  - O bump de `last_upload_activity_at` é um `UPDATE ... WHERE id AND status = draft` com `now()` do banco, feito depois de assinar as URLs.
  - Helper `createDraft` adicionado a `test/support/e2e-app.ts`; o PUT na URL pública usa `requestPresignedUrl` (o host `localhost:9000` não é alcançável de dentro do container).

### SI-03.9 — Endpoint GET /videos/:id/upload/parts (retomada do upload)
- **Status:** completed
- **Tests:** 2 unit + 1 integration (listUploadedParts) + 4 E2E; suíte completa 259 unit/integration + 66 E2E passando
- **Observations:**
  - Extraído `findOwnedDraft` privado em `VideoUploadService` (dono + `status = draft`), reusado por `signParts` e `listUploadedParts`.
  - A ordenação crescente é feita no serviço, sem depender da ordem devolvida pelo storage.

### SI-03.10 — Endpoint POST /videos/:id/upload/complete (conclusão e enfileiramento)
- **Status:** completed
- **Tests:** 15 unit + 2 integration (completeUpload, DB + MinIO + Redis reais) + 6 E2E; suíte completa 276 unit/integration + 72 E2E passando
- **Observations:**
  - **`EntityTooSmall` também vira `INVALID_UPLOAD_PARTS`**, além de `InvalidPart`/`InvalidPartOrder` do plano: é a resposta do storage quando uma parte que não é a última tem menos de 5 MiB — outra forma de "storage rejeita a lista"; sem o mapeamento daria 500.
  - Corrida (`UPDATE` com 0 linhas): relê a linha e reaplica a regra pelo novo estado (`processing` → reenfileira; `ready`/`failed` → 409; linha sumiu → 404).
  - Vídeo em `processing` usa `producer.enqueue` (como o plano manda), não `requeue`: um job `failed` com o mesmo `jobId` não é recriado por aqui — esse caso é do `reprocess` (SI-03.18) e do `requeue-stuck-processing`.
  - Novo `videoPrefixOf(id)` em `videos.constants.ts` (`originalKeyOf` passou a derivar dele).
  - E2E obtém a fila via `getQueueToken('video-processing')` e faz `obliterate` no `beforeEach`; nenhum worker roda nos testes.

### SI-03.11 — Entrypoint do worker e serviço video-worker
- **Status:** completed
- **Tests:** 3 unit (`worker.module.spec.ts`); suíte completa 279 unit/integration + 72 E2E passando; `tsc` 0; build gera `dist/main.worker.js`
- **Observations:**
  - **`WorkerModule` registra `TypeOrmModule.forFeature([Video, Channel, User])`**, não só `[Video]` como diz o plano: com `autoLoadEntities`, o TypeORM precisa dos metadados dos alvos das relações de `Video` (`Channel` → `User`) para inicializar.
  - Extraí `src/config/config-module.options.ts` e `src/database/typeorm.options.ts` para que API e worker compartilhem o mesmo schema Joi, namespaces e conexão em vez de duplicá-los; `AppModule` passou a usar os dois, sem mudança de comportamento.
  - `Dockerfile.worker` mantém `procps curl` do `Dockerfile.dev` e acrescenta `ffmpeg` (Debian 12 → FFmpeg 5.1.9); o `CMD` é `npm run start:worker:dev`, o mesmo `command` do serviço no Compose.
  - Queda do Redis verificada à mão: com `redis` parado o worker loga `getaddrinfo EAI_AGAIN redis` (stack trace cru do ioredis); quando `redis` volta, reconecta (2 conexões do worker) com `RestartCount` 0.
  - Os dois containers compartilham o `dist/` montado e `deleteOutDir: true`: um `npm run build` no `nestjs-api` apaga a saída do watch do worker. O worker em execução continua funcionando (módulos já carregados) e o watch recompila na próxima mudança — efeito colateral só de dev.

### SI-03.12 — Wrapper tipado de ffprobe/ffmpeg e classificação de mídia
- **Status:** completed
- **Tests:** 15 unit (classify + mapeamento de erros do probe) + 8 integration (FFmpeg + MinIO reais, no `video-worker`); suíte completa 302 unit/integration (no `video-worker`) + 72 E2E passando
- **Observations:**
  - **Falha de rede não vira `MediaUnreadableError`:** exit ≠ 0 só é tratado como arquivo ilegível quando o stderr não indica erro para alcançar o arquivo (`Server returned`, `Connection refused`, `Failed to resolve`…). URL expirada, 404 ou storage fora do ar continuam `FfmpegExecutionError` (transitório, com retry); timeout também. Coberto por um teste com objeto inexistente (HTTP 404).
  - Timeouts não constam no plano: `PROBE_TIMEOUT_MS = 60s` e `THUMBNAIL_TIMEOUT_MS = 120s` em `src/worker/media/media.constants.ts` (constantes, não env vars).
  - `durationSeconds` é `number | null`: usa a duração do container e, se ausente (WebM de MediaRecorder costuma vir sem), a do stream de vídeo.
  - `ffmpeg` do thumbnail recebe `-v error`, além dos argumentos do plano, para não acumular log; stderr é truncado nos últimos 2000 caracteres.
  - `extractFrame` confere que o JPEG foi gravado: o `ffmpeg` sai com 0 sem escrever nada quando o seek passa do fim. Nesse caso lança `FfmpegExecutionError`.
  - O classificador olha a primeira trilha de vídeo e a primeira de áudio. O container WebM é reconhecido pelo `format_name` `matroska,webm`, que o ffprobe também devolve para MKV; um `.mkv` com codecs aceitos passaria (a extensão já é barrada no upload).
  - Fixtures (H.264+AAC, `mpeg4`, HEVC via `libx265`, só áudio, bytes aleatórios) são gerados no `beforeAll`; o spec falha logo com uma mensagem apontando o `video-worker` se não houver FFmpeg. A suíte completa passou a rodar no `video-worker` (`nestjs-project/CLAUDE.md` atualizado).

### SI-03.13 — VideoProcessor: metadados, thumbnail e política de falha
- **Status:** completed
- **Tests:** 15 unit + 6 integration (DB + MinIO + Redis + FFmpeg reais, no `video-worker`); suíte completa 323 unit/integration (no `video-worker`) + 72 E2E passando
- **Observations:**
  - **Isolamento da fila nos testes (fora do plano):** testes e dev compartilham Postgres e Redis, e o container `video-worker` passou a consumir `video-processing` — ele roubaria os jobs enfileirados pelos testes (e `obliterate()` nos testes apagava as filas de dev). Novo `REDIS_DB` (Joi `0..15`, default 0) em `queue.config.ts`/`QueueModule`/`.env.example`, e `test/support/test-env.ts` (setupFile dos dois configs do Jest) força `REDIS_DB=1` nos testes (sobrescrevível por `TEST_REDIS_DB`).
  - **Concorrência:** `@Processor(VIDEO_PROCESSING_QUEUE)` sem opções, e `onApplicationBootstrap` aplica `worker.concurrency = VIDEO_WORKER_CONCURRENCY`: as opções do decorator são lidas no import, antes de o `ConfigModule` carregar o `.env`. O setter em runtime é suportado pelo BullMQ.
  - **Duração ausente vira `UNREADABLE_MEDIA`:** `ready` exige `duration_seconds` (CHECK); sem duração no container nem no stream o vídeo nunca ficaria pronto, então falha de forma permanente em vez de gastar todas as tentativas.
  - Gravar `failed` é best effort: se o próprio `UPDATE` falhar (banco fora), o erro é logado e o job falha mesmo assim; a linha fica em `processing` para o `requeue-stuck-processing` (SI-03.15).
  - `UPDATE processing → ready` com 0 linhas (o vídeo mudou de status durante o processamento) só gera um `warn`.
  - Novo `thumbnailKeyOf(id)` em `videos.constants.ts`; fixtures de mídia extraídos para `src/test/media-fixtures.ts` (compartilhado com o spec do SI-03.12).
  - "Storage indisponível em todas as tentativas" é coberto no integration com o original ausente (HTTP 404 → erro transitório) e `VIDEO_PROCESSING_ATTEMPTS=2`, backoff 100 ms.

### SI-03.14 — Endpoint GET /videos/:id (metadados públicos)
- **Status:** completed
- **Tests:** 3 unit + 2 integration (DB + MinIO reais) + 4 E2E; suíte completa 328 unit/integration (no `video-worker`) + 76 E2E passando
- **Observations:**
  - **Conflito no AC #4 / cenário 1.4:** o uuid interno aparece na `thumbnail_url`, porque a URL presignada carrega a chave `videos/{uuid}/thumbnail.jpg` e o plano deriva as chaves do uuid. O E2E verifica a ausência do uuid em todos os outros campos e a ausência de `channel_id`/`storage_key`/`upload_id`. Esconder o uuid também na URL exigiria mudar o esquema de chaves do storage (decisão de plano, pendente de aval).
  - `findReadyOrFail` filtra `status = ready` na própria query (`findOneBy({ public_id, status: READY })`), em vez de ler e comparar.
  - Novos helpers de teste: `src/test/video-seed.ts` (`seedVideo`, linha válida para cada status, usado em integration e E2E) e `channelIdOf` em `test/support/e2e-app.ts`.

### SI-03.15 — Endpoint GET /videos/:id/playback-url (streaming)
- **Status:** completed
- **Tests:** 2 unit + 1 integration (Range `bytes=0-99` → 206 contra MinIO real) + 3 E2E; suíte completa 331 unit/integration (no `video-worker`) + 79 E2E passando
- **Observations:**
  - Novo tipo `MediaUrl { url, expires_in }` em `video-media.service.ts`, a ser reaproveitado pelo `download-url` (SI-03.16).
  - O usuário seguiu sem responder sobre a exceção do uuid na `thumbnail_url` (SI-03.14); a URL de playback tem a mesma característica (`videos/{uuid}/original`). A questão continua em aberto.

### SI-03.16 — Endpoint GET /videos/:id/download-url (download)
- **Status:** completed
- **Tests:** 2 unit + 1 integration (MinIO real devolve o `Content-Disposition` exato) + 4 E2E; suíte completa 334 unit/integration (no `video-worker`) + 83 E2E passando
- **Observations:**
  - O MinIO repassa o `response-content-disposition` assinado sem alterar o valor (inclusive `filename*=UTF-8''v%C3%ADdeo%20final.mp4`), verificado no integration e no E2E.
  - No cenário 1.3, `../x"y.mp4` vira `xy.mp4` nos dois nomes (`filename` e `filename*` decodificado); o E2E verifica a ausência de `/`, `\` e `"` e a extensão `.mp4`.

### SI-03.17 — Endpoint GET /videos/:id/status (acompanhamento pelo dono)
- **Status:** completed
- **Tests:** 8 unit + 4 E2E; suíte completa 342 unit/integration (no `video-worker`) + 87 E2E passando
- **Observations:**
  - `VideoLifecycleService` criado só com `getStatus`; o `reprocess` (SI-03.18) entra nele também.
  - Sem integration-spec: o serviço só delega a `VideoAccessService.findOwnedOrFail`, cuja consulta já é coberta, e o E2E exercita o caminho com banco real.

### SI-03.18 — Endpoint POST /videos/:id/reprocess
- **Status:** completed
- **Tests:** 9 unit + 1 integration (DB + Redis reais) + 5 E2E; suíte completa 352 unit/integration (no `video-worker`) + 92 E2E passando
- **Observations:**
  - Ordem seguida a dos Technical actions: `UPDATE failed → processing` condicional (também em `failure_reason = PROCESSING_FAILED`) e depois `producer.requeue(id)`, que remove o job falho e enfileira. A prosa do API Contract cita "remover o job" antes do update; o resultado é o mesmo, e assim um update que perde a corrida (0 linhas → 409) não mexe na fila.
  - Vídeo em `processing` com job falho (ex.: o worker não conseguiu gravar `failed`) também é recuperado: `requeue` remove o job falho e enfileira de novo.
  - Novo helper `src/test/queue.ts` (`seedFailedJob`): deixa um job `process-video` com `jobId = videoId` no conjunto `failed` usando um worker descartável; usado no integration e no E2E.

### SI-03.19 — Jobs de manutenção: limpeza de rascunhos e reenfileiramento
- **Status:** completed
- **Tests:** 3 unit (despacho do `VideoMaintenanceProcessor`, fora do plano) + 9 integration (cleanup DB + MinIO; requeue DB + Redis; scheduler Redis); suíte completa 364 unit/integration (no `video-worker`) + 92 E2E passando
- **Observations:**
  - **MinIO só lista multiparts abertos com `Prefix` igual à chave exata do objeto:** com `Prefix = videos/{id}/` o `ListMultipartUploads` volta vazio mesmo com upload aberto. O teste consulta pela chave do original e confere que o upload estava aberto antes da limpeza (sem isso a asserção "abortado" passaria sempre).
  - O `DELETE` da linha é condicional a `status = draft`: um rascunho completado entre a seleção e a remoção não é apagado. Abort e `deletePrefix` já toleram ausência; há um teste com multipart abortado antes.
  - Falhas são isoladas por vídeo (log + contagem `{ removed, failed }`); a seleção não é paginada.
  - Nomes dos jobs em `queue.constants.ts` (`CLEANUP_STALE_DRAFTS_JOB`, `REQUEUE_STUCK_PROCESSING_JOB`).
  - Verificado no `video-worker` de dev: após dois restarts, `bull:video-maintenance:repeat` tem exatamente 2 schedulers.

### SI-03.20 — Exportar openapi.json e documentar o fluxo de vídeos
- **Status:** completed
- **Tests:** 19 integration novos em `src/openapi-export.integration-spec.ts` (9 operações × status do contrato, 9 × envelope de erro, menção a HEVC); suíte completa 383 unit/integration (no `video-worker`) + 92 E2E passando
- **Observations:**
  - **Descrição de `POST /videos` corrigida:** desde o SI-03.7 dizia que HEVC era "aceito, mas pode não tocar em todo navegador", o que contradiz o worker (HEVC → `UNSUPPORTED_CODEC`) e o AC #3. Agora diz que HEVC não é aceito e lista containers e codecs.
  - **Pré-existente, fora do escopo — DTOs vazios no `openapi.json`:** `openapi:export` roda via `ts-node`, sem o plugin CLI do `@nestjs/swagger`, e `src/metadata.ts` é só um stub; todo DTO de request sai com `properties: {}` (inclusive os de auth, já commitados assim na fase 02). Verificado que exportar do build (`nest build` + `node dist/openapi-export`) gera os schemas completos. O `openapi.json` desta fase foi gerado com o comando do plano; a correção fica pendente de decisão do usuário.
  - README: nova seção "Videos: upload and playback" (fluxo de upload, retomada, acompanhamento, endpoints anônimos, formatos aceitos, limitação HEVC com comando de conversão), inserida antes do restante do boilerplate do Nest, sem reescrevê-lo.

## Final verification (2026-12-08)

- Unit + integration (`video-worker`, `--runInBand`): 51 suítes, 383 testes passando
- E2E (`nestjs-api`): 12 suítes, 92 testes passando
- `npx tsc --noEmit`: exit 0
- Build (`npm run build`): exit 0, gera `dist/main.js` e `dist/main.worker.js`
- **Lint: falha** — `eslint "{src,apps,libs,test}/**/*.ts"` (o `npm run lint` sem `--fix`): 148 erros e 40 warnings em 10 arquivos, todos anteriores à Fase 03 (`src/auth/auth.service{.spec,.integration-spec}.ts`, `src/channels/channels.service{,.spec}.ts`, `src/common/filters/{domain,validation}-exception.filter.spec.ts`, `src/mail/mail.service.integration-spec.ts`, `src/test/create-test-data-source.ts`, `src/users/users.service.integration-spec.ts`, `test/auth.e2e-spec.ts`). Em `channels.service.ts` e `create-test-data-source.ts` os erros estão em linhas que a Fase 03 não alterou. Nenhum arquivo criado ou alterado pela Fase 03 tem erro de lint. Não corrigido por estar fora do escopo.
- **Decisão do usuário (2026-12-09):** fase marcada como `completed` aceitando a falha de lint como pendência **herdada** das Fases 01 e 02 — nenhum erro foi introduzido pela Fase 03. A correção do lint desses 10 arquivos deve ser tratada como tarefa separada.

## Ajustes de fechamento (2026-12-14)

- **Lint corrigido:** os 148 erros herdados das Fases 01/02 foram zerados (testes de auth, canais, filtros, e-mail, helper do Mailpit e `channels.service.ts`), sem mudança de comportamento. `npm run lint`: 0 erros (23 warnings).
- **CLAUDE.md:** `nestjs-project/CLAUDE.md` ganhou a seção "Videos" (endpoints, ciclo de status, fila/worker, chaves do storage, testes) e os serviços `minio`/`redis`/`mailpit`; o `CLAUDE.md` da raiz deixou de citar a fila como TBD.
- **Artefato intermediário removido:** `phase-03-videos.phase-a-v1.md` (snapshot da Fase A do plan-build) saiu da pasta da fase.
- Revalidação após os ajustes: unit + integration 51 suítes / 383 testes; E2E 12 suítes / 92 testes; `npx tsc --noEmit` exit 0; `npm run lint` exit 0.
